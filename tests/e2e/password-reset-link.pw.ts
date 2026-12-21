import { test, expect, type Page, type Route } from '@playwright/test';

// The reset email's link (#206). It lands on /account/reset with a recovery
// session in the URL fragment (the client uses Supabase's implicit flow).
// Supabase is faked: tokens map to users, and password saves are recorded.

const AUTH_KEY = 'sb-hntlvhspyllaaidvxlox-auth-token';
const RESET_USER = { id: '20000000-0000-4000-8000-000000000001', email: 'reset@example.com' };
const OTHER_USER = { id: '20000000-0000-4000-8000-000000000002', email: 'other@example.com' };
const TOKENS: Record<string, typeof RESET_USER> = { 'recovery-token': RESET_USER, 'other-token': OTHER_USER };

interface Fake {
	saved: string[];
	failSave?: boolean;
}

const user = (u: typeof RESET_USER) => ({ ...u, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' });

async function fakeSupabase(page: Page, fake: Fake) {
	await page.context().route(/supabase\.co/, async (route: Route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		const json = (value: unknown, status = 200) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
		if (path.endsWith('/auth/v1/user')) {
			const token = (req.headers()['authorization'] ?? '').replace('Bearer ', '');
			const who = TOKENS[token];
			if (!who) return json({ code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }, 401);
			if (req.method() === 'PUT') {
				if (fake.failSave) return json({ code: 500, error_code: 'unexpected_failure', msg: 'Something went wrong' }, 500);
				fake.saved.push(JSON.parse(req.postData() ?? '{}').password);
			}
			return json(user(who));
		}
		if (path.endsWith('/auth/v1/logout')) return route.fulfill({ status: 204 });
		if (path.endsWith('/rpc/is_campaign_gm')) return json(false);
		return json([]);
	});
}

const link = (token = 'recovery-token') =>
	`/account/reset#access_token=${token}&refresh_token=r-${token}&expires_in=3600&expires_at=${Math.floor(Date.now() / 1000) + 3600}&token_type=bearer&type=recovery`;

async function signInAs(page: Page, u: typeof RESET_USER, token: string) {
	await page.addInitScript(
		([key, value]) => {
			if (!localStorage.getItem(key)) localStorage.setItem(key, value);
		},
		[
			AUTH_KEY,
			JSON.stringify({
				access_token: token,
				refresh_token: `r-${token}`,
				token_type: 'bearer',
				expires_in: 3600,
				expires_at: Math.floor(Date.now() / 1000) + 3600,
				user: user(u)
			})
		]
	);
}

const recoveryMark = (page: Page) => page.evaluate(() => sessionStorage.getItem('cybrdek.recovery'));

test('a reset link signs you in, asks for the new password twice, saves it and goes Home', async ({ page }) => {
	const fake: Fake = { saved: [] };
	await fakeSupabase(page, fake);
	await page.goto(link());
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
	await expect(page).toHaveTitle('CHOOSE A NEW PASSWORD // CYBRDEK');
	await expect(page.getByText('For reset@example.com.')).toBeVisible();
	expect(await recoveryMark(page)).toBe(RESET_USER.id);

	// Reloading keeps the screen: the link's session and the reset mark both survive.
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();

	await page.getByLabel('New password', { exact: true }).fill('a-new-password');
	await page.getByLabel('Type it again').fill('a-different-one');
	await page.getByRole('button', { name: 'SAVE NEW PASSWORD' }).click();
	await expect(page.getByRole('alert')).toHaveText("The two passwords don't match.");
	expect(fake.saved).toEqual([]);

	await page.getByLabel('Type it again').fill('a-new-password');
	await page.getByRole('button', { name: 'SAVE NEW PASSWORD' }).click();
	await expect(page).toHaveURL(/\/$/);
	expect(fake.saved).toEqual(['a-new-password']);
	expect(await recoveryMark(page)).toBeNull();

	// Done: the page no longer offers a reset.
	await page.goto('/account/reset');
	await expect(page.getByRole('heading', { name: 'Nothing to reset' })).toBeVisible();
});

test('a failed save says so and keeps the reset open', async ({ page }) => {
	const fake: Fake = { saved: [], failSave: true };
	await fakeSupabase(page, fake);
	await page.goto(link());
	await page.getByLabel('New password', { exact: true }).fill('a-new-password');
	await page.getByLabel('Type it again').fill('a-new-password');
	await page.getByRole('button', { name: 'SAVE NEW PASSWORD' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page).toHaveURL(/\/account\/reset/);
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
	expect(await recoveryMark(page)).toBe(RESET_USER.id);
});

test('a link opened while signed in as someone else switches to the reset account', async ({ page }) => {
	await fakeSupabase(page, { saved: [] });
	await signInAs(page, OTHER_USER, 'other-token');
	await page.goto('/account');
	await expect(page.getByText('Signed in as')).toContainText('other@example.com');
	await page.goto(link());
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
	await expect(page.getByText('For reset@example.com.')).toBeVisible();
});

test('a link opened while a private campaign is selected still opens the reset', async ({ page }) => {
	// In a private campaign, an account change mid-page reloads it (gm.svelte.ts),
	// so the reset is noted before that check. Opening the link is a fresh page
	// load, though: the first auth event is already the reset account, so no
	// reload happens here. This checks the private-campaign path still lands on
	// the reset screen.
	await fakeSupabase(page, { saved: [] });
	await signInAs(page, OTHER_USER, 'other-token');
	await page.addInitScript(() => {
		localStorage.setItem('cybrdek:campaign', JSON.stringify({ id: 'c0000000-0000-4000-8000-0000000000aa', name: 'Home Game' }));
	});
	await page.goto('/account');
	await expect(page.getByText('Signed in as')).toContainText('other@example.com');
	await page.goto(link());
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
	await expect(page.getByText('For reset@example.com.')).toBeVisible();
	expect(await recoveryMark(page)).toBe(RESET_USER.id);
});

test('an ordinary session on /account/reset is pointed to the account page', async ({ page }) => {
	await fakeSupabase(page, { saved: [] });
	await signInAs(page, OTHER_USER, 'other-token');
	await page.goto('/account/reset');
	await expect(page.getByRole('heading', { name: 'Nothing to reset' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'GO TO YOUR ACCOUNT →' })).toHaveAttribute('href', '/account');
	await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
});

test('an expired or used link explains, and offers a new one', async ({ page }) => {
	await fakeSupabase(page, { saved: [] });
	await page.goto('/account/reset#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
	await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();
	await page.getByRole('link', { name: 'SEND A NEW LINK →' }).click();
	await expect(page).toHaveURL(/\/account\?forgot$/);
	await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
});

test('with no link at all, the page says what it is for', async ({ page }) => {
	await fakeSupabase(page, { saved: [] });
	await page.goto('/account/reset');
	await expect(page.getByRole('heading', { name: 'Open your reset link' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Homebrew Content Policy' })).toBeVisible();
});

test('signing out in another tab ends the reset', async ({ page, context }) => {
	await fakeSupabase(page, { saved: [] });
	await page.goto(link());
	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();

	const other = await context.newPage();
	await other.goto('/account');
	await other.getByRole('button', { name: 'SIGN OUT' }).click();
	await expect(other.getByRole('heading', { name: 'Log in' })).toBeVisible();

	await expect(page.getByRole('heading', { name: 'Choose a new password' })).toHaveCount(0);
	await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
	expect(await recoveryMark(page)).toBeNull();
});

test('only the tab the link opened in shows the reset, even after a reload', async ({ page, context }) => {
	// Supabase broadcasts PASSWORD_RECOVERY to every open tab; only the link's
	// own tab should treat it as a reset.
	await fakeSupabase(page, { saved: [] });
	await page.goto('/account/reset');
	await expect(page.getByRole('heading', { name: 'Open your reset link' })).toBeVisible();

	const linkTab = await context.newPage();
	await linkTab.goto(link());
	await expect(linkTab.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();

	// The tab that was already open is signed in now (same account), but isn't resetting.
	await expect(page.getByRole('heading', { name: 'Nothing to reset' })).toBeVisible();
	await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
	expect(await recoveryMark(page)).toBeNull();
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Nothing to reset' })).toBeVisible();

	await linkTab.reload();
	await expect(linkTab.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
});
