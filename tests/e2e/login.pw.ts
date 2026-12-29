import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { campaignUrl } from './campaign-access.ts';

// Password login, and asking for a reset email. Supabase is faked, so this
// checks the app's side: what it sends and where it takes you.
const MINE = 'c0000000-0000-4000-8000-000000000002';

interface Fake {
	accounts: Record<string, string>;
	joined: string[];
	passwords: string[];
	// Reset-email requests: the address and where the link should return to.
	resets: { email: string; redirectTo: string }[];
	// When set, the reset request fails with this HTTP status (e.g. 429).
	resetStatus?: number;
	// When set, the reset request waits for this before answering.
	resetGate?: Promise<void>;
	// Email confirmation on: sign-up returns no session until the link is opened.
	confirm?: boolean;
	// Addresses that signed up but haven't confirmed yet.
	unconfirmed?: string[];
	// Sign-up and resend requests, with where their link returns to.
	signups?: { email: string; redirectTo: string }[];
	resends?: { email: string; type: string; redirectTo: string }[];
	// When set, a resend waits for this, then fails with resendStatus if that's set.
	resendGate?: Promise<void>;
	resendStatus?: number;
}

const session = (email: string) => {
	const user = { id: 'u1', aud: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '' };
	return { access_token: 'test-token', refresh_token: 'test-refresh', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
};

async function fakeSupabase(page: Page, fake: Fake) {
	await page.context().route(/supabase\.co/, async (route: Route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		const body = JSON.parse(req.postData() ?? '{}');
		const json = (value: unknown, status = 200) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
		const fail = (code: string, msg: string, status: number) => json({ code: status, error_code: code, msg }, status);
		const redirectTo = new URL(req.url()).searchParams.get('redirect_to') ?? '';
		if (path.endsWith('/auth/v1/signup')) {
			fake.signups?.push({ email: body.email, redirectTo });
			if (fake.confirm) {
				// Confirmation on: a user with no session, for new and existing addresses alike.
				if (!fake.accounts[body.email]) {
					fake.accounts[body.email] = body.password;
					fake.unconfirmed?.push(body.email);
				}
				return json(session(body.email).user);
			}
			if (fake.accounts[body.email]) return fail('user_already_exists', 'User already registered', 422);
			fake.accounts[body.email] = body.password;
			return json(session(body.email));
		}
		if (path.endsWith('/auth/v1/resend')) {
			fake.resends?.push({ email: body.email, type: body.type, redirectTo });
			await fake.resendGate;
			if (fake.resendStatus) return fail('over_email_send_rate_limit', 'email rate limit exceeded', fake.resendStatus);
			return json({});
		}
		if (path.endsWith('/auth/v1/token')) {
			if (fake.accounts[body.email] !== body.password) return fail('invalid_credentials', 'Invalid login credentials', 400);
			if (fake.unconfirmed?.includes(body.email)) return fail('email_not_confirmed', 'Email not confirmed', 400);
			return json(session(body.email));
		}
		if (path.endsWith('/auth/v1/user')) {
			if (req.method() === 'PUT') {
				fake.passwords.push(body.password);
				return json(session('gm@example.com').user);
			}
			return json(session('player@example.com').user); // whoever the link's token belongs to
		}
		if (path.endsWith('/auth/v1/recover')) {
			fake.resets.push({ email: body.email, redirectTo: new URL(req.url()).searchParams.get('redirect_to') ?? '' });
			await fake.resetGate;
			if (fake.resetStatus) return fail('over_email_send_rate_limit', 'email rate limit exceeded', fake.resetStatus);
			return json({}); // the same for every address, account or not
		}
		if (path.endsWith('/rpc/is_campaign_gm')) return json(false);
		if (path.endsWith('/rpc/join_campaign')) {
			fake.joined.push(body.invite_code);
			return json(MINE);
		}
		if (path.endsWith('/campaigns')) return json({ id: MINE, name: 'Friend Game', is_public: false });
		return json([]);
	});
}

const fresh = (accounts: Record<string, string> = {}): Fake => ({ accounts, joined: [], passwords: [], resets: [] });

async function fill(page: Page, email: string, password: string) {
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password', { exact: true }).fill(password);
}

test('a new player creates an account from an invite and joins, with no email', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.goto('/join/abc123');
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	await fill(page, 'player@example.com', 'long-enough');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();

	await expect(page.getByLabel('Campaign display name')).toHaveValue('');
	await page.getByRole('button', { name: 'SKIP FOR NOW' }).click();
	await expect(page).toHaveURL(new RegExp(`${campaignUrl('', MINE)}$`));
	expect(fake.accounts['player@example.com']).toBe('long-enough');
	expect(fake.joined).toEqual(['abc123']);
});

test('a returning player signs in; a wrong password says so and joins nothing', async ({ page }) => {
	const fake = fresh({ 'player@example.com': 'right-password' });
	await fakeSupabase(page, fake);
	await page.goto('/join/abc123');
	await fill(page, 'player@example.com', 'wrong-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText('Wrong email or password.');
	expect(fake.joined).toEqual([]);

	await fill(page, 'player@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByLabel('Campaign display name')).toHaveValue('');
	await page.getByRole('button', { name: 'SKIP FOR NOW' }).click();
	await expect(page).toHaveURL(new RegExp(`${campaignUrl('', MINE)}$`));
	expect(fake.joined).toEqual(['abc123']);
});

test("signing up with an address that has an account doesn't say so", async ({ page }) => {
	// Supabase may answer "already registered": the screen stays neutral anyway.
	const fake = fresh({ 'player@example.com': 'right-password' });
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	await fill(page, 'player@example.com', 'another-password');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
	await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
	await expect(page.getByRole('status')).toContainText('If player@example.com is new here');
	await expect(page.getByText('already has an account')).toHaveCount(0);
	expect(fake.accounts['player@example.com']).toBe('right-password');
});

test('there is no magic-link button, and a signed-in player can change their password', async ({ page }) => {
	const fake = fresh({ 'gm@example.com': 'old-password' });
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await expect(page.getByRole('button', { name: /email me a link/i })).toHaveCount(0);

	await fill(page, 'gm@example.com', 'old-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByLabel('New password').fill('a-new-password');
	await page.getByRole('button', { name: 'SET PASSWORD' }).click();
	await expect(page.getByText('Password saved.')).toBeVisible();
	expect(fake.passwords).toEqual(['a-new-password']);
});

test('signed out, home opens on the splash; CREATE ACCOUNT opens the login page on its sign-up tab (#109, #192, #206)', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.goto('/');
	const splash = page.getByRole('region', { name: /Characters, and Campaigns in one Place/ });
	await expect(splash).toBeVisible();
	await splash.getByRole('link', { name: 'CREATE ACCOUNT' }).click();
	await expect(page).toHaveURL(/\/account\?new$/);
	await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
	await expect(page.getByRole('tab', { name: 'CREATE ACCOUNT' })).toHaveAttribute('aria-selected', 'true');
	await fill(page, 'new@example.com', 'long-enough');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();

	// No account type to pick: the same account is a GM or a player per campaign.
	await expect(page.getByRole('heading', { name: 'ACCOUNT', exact: true })).toBeVisible();
	await expect(page.getByText('Signed in as')).toBeVisible();
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Home' })).toBeAttached();
	await expect(page.getByRole('region', { name: /Characters, and Campaigns in one Place/ })).toHaveCount(0);
	expect(fake.accounts['new@example.com']).toBe('long-enough');
});

test('old /gm links still work: they land on the account page with the rest of the URL', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto('/gm?from=old#section');
	await expect(page).toHaveURL(/\/account\?from=old#section$/);
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
});

// The login page on the moon backdrop (#206).
test('the login page sits on the moon: tabs follow the splash buttons, arrow keys and the reset link', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto('/');
	await page.getByRole('region', { name: /Characters, and Campaigns in one Place/ }).getByRole('link', { name: 'LOG IN' }).click();
	await expect(page).toHaveURL(/\/account$/);
	await expect(page).toHaveTitle('LOG IN // CYBRDEK');
	const login = page.getByRole('region', { name: 'Log in' });
	await expect(login.getByRole('img', { name: /moon/ })).toBeVisible();
	await expect(login.getByRole('tab', { name: 'LOG IN' })).toHaveAttribute('aria-selected', 'true');
	await expect(login.getByRole('tabpanel', { name: 'LOG IN' })).toBeVisible();

	// Arrow keys move between the tabs, and focus goes with them.
	await login.getByRole('tab', { name: 'LOG IN' }).focus();
	await page.keyboard.press('ArrowRight');
	// (The region is named after the title, so it's "Create your account" now.)
	await expect(page.getByRole('tab', { name: 'CREATE ACCOUNT' })).toBeFocused();
	await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
	await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'new-password');
	await page.keyboard.press('ArrowLeft');
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();

	// Forgot password: no tabs, just the email, and a way back.
	await page.getByRole('button', { name: 'Forgot password?' }).click();
	await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
	await expect(page.getByRole('tablist')).toHaveCount(0);
	await expect(page.getByLabel('Email')).toBeVisible();
	await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await expect(page.getByRole('tab', { name: 'LOG IN' })).toHaveAttribute('aria-selected', 'true');

	// The notice rides inside the page; the footer's copy stays hidden.
	await expect(page.getByRole('region', { name: 'Log in' }).getByRole('link', { name: 'Homebrew Content Policy' })).toBeVisible();
	await expect(page.locator('footer')).toBeHidden();
});

test('a wrong password marks the fields and the readout says DENIED', async ({ page }) => {
	await fakeSupabase(page, fresh({ 'player@example.com': 'right-password' }));
	await page.goto('/account');
	const readout = page.locator('.readout');
	await expect(readout).toContainText('AUTH REQUEST');
	await expect(readout).not.toContainText('DENIED');
	await fill(page, 'player@example.com', 'wrong-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText('Wrong email or password.');
	await expect(readout).toContainText('DENIED');
	await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');

	// Switching tabs clears it.
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	await expect(readout).not.toContainText('DENIED');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const [name, size] of [
	['phone', { width: 390, height: 844 }],
	['short landscape phone', { width: 844, height: 390 }]
] as const) {
	test(`on a ${name} every control is reachable and nothing is cut off`, async ({ page }) => {
		await page.setViewportSize(size);
		await fakeSupabase(page, fresh());
		await page.goto('/account');
		const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflowX).toBeLessThanOrEqual(0);
		// When the panel needs more room than the screen, the page scrolls rather
		// than clipping it: each control can be scrolled to and seen whole.
		const reachable = async (controls: Locator[]) => {
			for (const control of controls) {
				await control.scrollIntoViewIfNeeded();
				await expect(control).toBeInViewport({ ratio: 0.95 }); // allows sub-pixel rounding
			}
		};
		const notice = page.getByRole('link', { name: 'Homebrew Content Policy' });
		await reachable([
			page.getByRole('tab', { name: 'CREATE ACCOUNT' }),
			page.getByLabel('Email'),
			page.getByLabel('Password', { exact: true }),
			page.getByRole('button', { name: 'LOG IN', exact: true }),
			page.getByRole('button', { name: 'Forgot password?' }),
			notice
		]);
		// CREATE ACCOUNT and the reset form carry more text; check them too, and
		// with the text enlarged to 150%.
		await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
		await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
		await reachable([page.getByLabel('Password', { exact: true }), page.getByRole('button', { name: 'CREATE ACCOUNT', exact: true }), notice]);
		await page.getByRole('tab', { name: 'LOG IN' }).click();
		await page.getByRole('button', { name: 'Forgot password?' }).click();
		await reachable([page.getByLabel('Email'), page.getByRole('button', { name: 'SEND RESET LINK' }), page.getByRole('button', { name: '← Back to log in' }), notice]);
		// Nothing in the login page or the top bar runs off the side (#214 fixed the bar).
		const wide = await page.evaluate(() =>
			[...document.querySelectorAll('.moon-stage .panel *, .bar *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).length
		);
		expect(wide).toBe(0);
	});
}

test('Back and Forward between the two tabs start the form clean', async ({ page }) => {
	await fakeSupabase(page, fresh({ 'player@example.com': 'right-password' }));
	await page.goto('/account');
	await fill(page, 'player@example.com', 'wrong-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.locator('.readout')).toContainText('DENIED');
	await page.goto('/account?new');
	await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
	await page.goForward();
	await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
	await expect(page.locator('.readout')).not.toContainText('DENIED');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
});

test('a cold load of /account?new never flashes the footer or the old panel', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await fakeSupabase(page, fresh());
	await page.addInitScript(() => {
		const w = window as unknown as { __flash: string[] };
		w.__flash = [];
		const look = () => {
			const at = `@${Math.round(performance.now())}ms`;
			if (document.body?.textContent?.includes('CHECKING')) w.__flash.push(`checking ${at}`);
			// Before the stylesheets load the browser paints nothing, so only check after.
			const footer = document.querySelector('.shell > footer');
			if (footer && document.styleSheets.length && getComputedStyle(footer).display !== 'none') w.__flash.push(`footer ${at}`);
		};
		new MutationObserver(look).observe(document, { childList: true, subtree: true });
	});
	for (let load = 0; load < 3; load++) {
		if (load) await page.reload();
		else await page.goto('/account?new');
		await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
		expect(await page.evaluate(() => (window as unknown as { __flash: string[] }).__flash)).toEqual([]);
	}
});

test('Forgot sends one reset request that comes back to /account/reset, and says the same for any address', async ({ page }) => {
	const fake = fresh({ 'player@example.com': 'right-password' });
	await fakeSupabase(page, fake);
	for (const email of ['player@example.com', 'nobody@example.com']) {
		await page.goto('/account');
		await page.getByRole('button', { name: 'Forgot password?' }).click();
		await page.getByLabel('Email').fill(email);
		await page.getByRole('button', { name: 'SEND RESET LINK' }).click();
		await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
		await expect(page.getByRole('status')).toHaveText(`If ${email} has an account, a reset link is on its way. It works once, for an hour.`);
		await expect(page.locator('.readout')).toContainText('RESET LINK');
	}
	expect(fake.resets.map((r) => r.email)).toEqual(['player@example.com', 'nobody@example.com']);
	for (const reset of fake.resets) expect(new URL(reset.redirectTo).pathname).toBe('/account/reset');

	// Back to log in, and Try again returns to the Forgot form.
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByRole('button', { name: 'SEND RESET LINK' })).toBeVisible();
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await expect(page.getByRole('tab', { name: 'LOG IN' })).toHaveAttribute('aria-selected', 'true');
});

test('a failed reset request says to try again, without claiming the email was sent', async ({ page }) => {
	const fake = fresh();
	fake.resetStatus = 429;
	await fakeSupabase(page, fake);
	await page.goto('/account?forgot');
	await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
	await page.getByLabel('Email').fill('player@example.com');
	await page.getByRole('button', { name: 'SEND RESET LINK' }).click();
	await expect(page.getByRole('alert')).toHaveText("Couldn't send the email right now. Try again in a minute.");
	await expect(page.getByRole('heading', { name: 'Check your email' })).toHaveCount(0);
	expect(fake.resets).toHaveLength(1);
});

test('while a reset is sending, the address and Back are locked, and Sent names the address that was sent', async ({ page }) => {
	let release = () => {};
	const fake = fresh();
	fake.resetGate = new Promise((resolve) => (release = resolve));
	await fakeSupabase(page, fake);
	await page.goto('/account?forgot');
	await page.getByLabel('Email').fill('first@example.com');
	await page.getByRole('button', { name: 'SEND RESET LINK' }).click();
	await expect(page.getByLabel('Email')).toHaveAttribute('readonly', '');
	await expect(page.getByRole('button', { name: '← Back to log in' })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'SEND RESET LINK' })).toBeDisabled();
	release();
	await expect(page.getByRole('status')).toContainText('If first@example.com has an account');
	expect(fake.resets.map((r) => r.email)).toEqual(['first@example.com']);
});

const confirming = (accounts: Record<string, string> = {}, unconfirmed: string[] = []): Fake => ({
	...fresh(accounts),
	confirm: true,
	unconfirmed,
	signups: [],
	resends: []
});

test('with confirmation on, signing up asks you to confirm your email and waits before sending again', async ({ page }) => {
	const fake = confirming();
	await fakeSupabase(page, fake);
	await page.goto('/account?new');
	await fill(page, 'new@example.com', 'long-enough');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
	await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('If new@example.com is new here, a confirmation link is on its way. Open it to finish signing up.');
	await expect(page.locator('.readout')).toContainText('AWAITING CONFIRMATION');
	await expect(page.getByRole('tablist')).toHaveCount(0);
	// Not signed in yet, and the link comes back Home.
	await expect(page.getByText('Signed in as')).toHaveCount(0);
	expect(fake.signups).toHaveLength(1);
	expect(new URL(fake.signups![0].redirectTo).pathname).toBe('/');
	// The first email has just gone, so "Send it again" waits.
	await expect(page.getByRole('button', { name: /^Send it again \(\d+s\)$/ })).toBeDisabled();
	expect(fake.resends).toEqual([]);
});

test('from an invite, the confirmation link comes back to the invite, which then joins', async ({ page }) => {
	const fake = confirming();
	await fakeSupabase(page, fake);
	await page.goto('/join/abc123');
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	await fill(page, 'player@example.com', 'long-enough');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
	await expect(page.getByRole('status')).toContainText('If player@example.com is new here');
	expect(fake.joined).toEqual([]);
	expect(new URL(fake.signups![0].redirectTo).pathname).toBe('/join/abc123');

	// Opening the link (a fresh page, as from an email app): Supabase sends you
	// back signed in, and the invite joins.
	await page.goto('about:blank');
	const exp = Math.floor(Date.now() / 1000) + 3600;
	await page.goto(`/join/abc123#access_token=test-token&refresh_token=test-refresh&expires_in=3600&expires_at=${exp}&token_type=bearer&type=signup`);
	await expect(page.getByLabel('Campaign display name')).toBeVisible();
	expect(fake.joined).toEqual(['abc123']);
});

test('logging in before confirming says so, and can send the confirmation again', async ({ page }) => {
	const fake = confirming({ 'late@example.com': 'right-password' }, ['late@example.com']);
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await fill(page, 'late@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText('Confirm your email first. Check your inbox, or send the link again.');
	await expect(page.locator('.readout')).not.toContainText('DENIED');
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
	await expect(page.getByText('Sent again.')).toBeVisible();
	expect(fake.resends).toHaveLength(1);
	expect(fake.resends![0]).toMatchObject({ email: 'late@example.com', type: 'signup' });
	expect(new URL(fake.resends![0].redirectTo).pathname).toBe('/');
});

test('signing up again with an address that has an account gives the same neutral screen', async ({ page }) => {
	const fake = confirming({ 'player@example.com': 'right-password' });
	await fakeSupabase(page, fake);
	await page.goto('/account?new');
	await fill(page, 'player@example.com', 'another-password');
	await page.getByRole('button', { name: 'CREATE ACCOUNT' }).click();
	await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
	await expect(page.getByText('Already have an account with this email? Log in instead.', { exact: false })).toBeVisible();
	expect(fake.accounts['player@example.com']).toBe('right-password');
});

test('the resend offer belongs to the address that was refused, and each address waits on its own', async ({ page }) => {
	const fake = confirming({ 'a@example.com': 'pass-a', 'b@example.com': 'pass-b' }, ['a@example.com', 'b@example.com']);
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await fill(page, 'a@example.com', 'pass-a');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	const offer = page.getByRole('button', { name: 'Send the confirmation email again' });
	await expect(offer).toBeVisible();
	// Editing the address withdraws the offer.
	await page.getByLabel('Email').fill('b@example.com');
	await expect(offer).toHaveCount(0);
	await page.getByLabel('Email').fill('a@example.com');
	await expect(offer).toBeVisible();
	await offer.click();
	await expect(page.getByRole('status')).toContainText('If a@example.com is new here');
	await expect(page.getByText('Sent again.')).toBeVisible();
	await expect(page.getByRole('button', { name: /^Send it again \(\d+s\)$/ })).toBeDisabled();

	// Logging in as A again during its wait: the offer shows the countdown, no second send.
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await fill(page, 'a@example.com', 'pass-a');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByRole('status')).toContainText('If a@example.com is new here');
	await expect(page.getByRole('button', { name: /^Send it again \(\d+s\)$/ })).toBeDisabled();
	await expect(page.getByText('Sent again.')).toHaveCount(0);
	expect(fake.resends!.map((r) => r.email)).toEqual(['a@example.com']);

	// A's wait doesn't hold up B.
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await fill(page, 'b@example.com', 'pass-b');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByRole('status')).toContainText('If b@example.com is new here');
	expect(fake.resends!.map((r) => r.email)).toEqual(['a@example.com', 'b@example.com']);
});

test('a resend that fails after you moved on leaves no error behind', async ({ page }) => {
	let release = () => {};
	const fake = confirming({ 'late@example.com': 'right-password' }, ['late@example.com']);
	fake.resendGate = new Promise((resolve) => (release = resolve));
	fake.resendStatus = 429;
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await fill(page, 'late@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByRole('button', { name: 'Send the confirmation email again' })).toBeDisabled();
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	release();
	await expect.poll(() => fake.resends!.length).toBe(1);
	await page.waitForTimeout(300); // let the late reply land
	await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a resend that fails stays on the login screen and says so', async ({ page }) => {
	const fake = confirming({ 'late@example.com': 'right-password' }, ['late@example.com']);
	fake.resendStatus = 429;
	await fakeSupabase(page, fake);
	await page.goto('/account');
	await fill(page, 'late@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByRole('alert')).toHaveText("Couldn't send the email right now. Try again in a minute.");
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
	await expect(page.getByText('is new here')).toHaveCount(0);
});

// A confirmation link that expired or was already used comes back with an error
// instead of a session (#226).
const EXPIRED = 'error=access_denied&error_code=otp_expired&error_description=Visit+evil.example+now';
const ADVICE = "If you've confirmed your email, log in. If not, log in anyway and we'll offer to send a new link.";
const notice = (page: Page) => page.getByRole('status').filter({ hasText: 'That link' });

for (const [where, url] of [['hash', `/#${EXPIRED}`], ['query', `/?${EXPIRED}`]]) {
	test(`a used or expired confirmation link explains itself on the login page (error in the ${where})`, async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await fakeSupabase(page, fresh());
		await page.goto('/rules');
		await page.goto(url);
		await expect(page).toHaveURL(/\/account$/);
		await expect(notice(page)).toHaveText(`That link has expired or was already used. ${ADVICE}`);
		// The link's own text could be anyone's, so it's never shown.
		await expect(page.getByText('evil.example')).toHaveCount(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		// Refreshing doesn't repeat it, and Back goes past Home rather than looping.
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
		await expect(notice(page)).toHaveCount(0);
		await page.goBack();
		await expect(page).toHaveURL(/\/rules$/);
	});
}

test('any other link error gets plain advice, and changing tabs clears it', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto('/#error=server_error&error_code=something_new');
	await expect(notice(page)).toHaveText(`That link didn't work. ${ADVICE}`);
	await page.getByRole('tab', { name: 'CREATE ACCOUNT' }).click();
	await expect(notice(page)).toHaveCount(0);
	await page.getByRole('tab', { name: 'LOG IN' }).click();
	await expect(notice(page)).toHaveCount(0);
});

test('leaving the login page clears the link notice', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto(`/#${EXPIRED}`);
	await expect(notice(page)).toBeVisible();
	await page.getByRole('link', { name: 'CYBRDEK://', exact: true }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.getByRole('link', { name: 'LOG IN' }).first().click();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
	await expect(notice(page)).toHaveCount(0);
});

test('an expired link from an invite keeps the invite: a new link returns to it, and logging in joins', async ({ page }) => {
	const fake = confirming({ 'late@example.com': 'right-password' }, ['late@example.com']);
	await fakeSupabase(page, fake);
	await page.goto(`/join/abc123#${EXPIRED}`);
	await expect(notice(page)).toBeVisible();
	await expect(page).toHaveURL(/\/join\/abc123$/);
	await fill(page, 'late@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await page.getByRole('button', { name: 'Send the confirmation email again' }).click();
	await expect(page.getByText('Sent again.')).toBeVisible();
	expect(new URL(fake.resends![0].redirectTo).pathname).toBe('/join/abc123');

	fake.unconfirmed = []; // confirmed on another device
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await fill(page, 'late@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByLabel('Campaign display name')).toBeVisible();
	expect(fake.joined).toEqual(['abc123']);
});

test('the link notice stays with its own invite, not the next one', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto(`/join/abc123#${EXPIRED}`);
	await expect(notice(page)).toBeVisible();
	// An in-app link, so the page changes without a reload and keeps the form.
	await page.evaluate(() => {
		(window as { stayed?: boolean }).stayed = true;
		const link = document.createElement('a');
		link.href = '/join/other456';
		document.body.append(link);
		link.click();
	});
	await expect(page).toHaveURL(/\/join\/other456$/);
	expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
	await expect(page.getByLabel('Email')).toBeVisible();
	await expect(notice(page)).toHaveCount(0);
});

test('someone already signed in who opens a used link just gets Home', async ({ page }) => {
	await fakeSupabase(page, fresh({ 'player@example.com': 'right-password' }));
	await page.goto('/account');
	await fill(page, 'player@example.com', 'right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'ACCOUNT', exact: true })).toBeVisible();
	await page.goto('about:blank');
	await page.goto(`/#${EXPIRED}`);
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	await expect(notice(page)).toHaveCount(0);
});

test('a failed reset link keeps its own message and leaves no sign-up notice behind', async ({ page }) => {
	await fakeSupabase(page, fresh());
	await page.goto(`/account/reset#${EXPIRED}`);
	await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();
	await page.getByRole('link', { name: 'SEND A NEW LINK →' }).click();
	await page.getByRole('button', { name: '← Back to log in' }).click();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
	await expect(notice(page)).toHaveCount(0);
});
