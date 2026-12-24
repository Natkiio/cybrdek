import { test, expect, type Page, type Route } from '@playwright/test';
import { expectCampaign, expectNoCampaign } from './nav.ts';

// Campaigns (#60). Supabase is faked, so this checks the app's side: which
// campaign it asks for and how it moves between them. Tests that the database
// itself keeps campaigns apart are in tests/db/campaigns.test.ts.
const VOYAGE = '00000000-0000-4000-8000-000000000001';
const REF = 'hntlvhspyllaaidvxlox';
const MINE = 'c0000000-0000-4000-8000-000000000002';

interface Fake {
	campaigns: { id: string; name: string; is_public: boolean }[];
	members: { campaign_id: string; user_id: string; role: string }[];
	gmOf: string[];
	loreRequests: string[];
	loreInserts: Record<string, unknown>[];
	joined: string[];
	uploads?: boolean; // players_upload_maps on the campaign
	rejectUploads?: boolean; // the next settings save fails
}


// Like PostgREST: keep only the rows that match the query's eq. filters.
const matching = <T extends Record<string, unknown>>(rows: T[], url: URL) =>
	rows.filter((row) => [...url.searchParams].every(([key, value]) => !value.startsWith('eq.') || !(key in row) || String(row[key]) === value.slice(3)));

async function fakeSupabase(page: Page, fake: Fake) {
	await page.context().route(/supabase\.co/, async (route: Route) => {
		const req = route.request();
		const url = new URL(req.url());
		const json = (body: unknown, status = 200) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
		const path = url.pathname;
		if (path.endsWith('/rpc/is_campaign_gm')) return json(fake.gmOf.includes(JSON.parse(req.postData() ?? '{}').campaign));
		if (path.endsWith('/rpc/create_campaign')) {
			const name = JSON.parse(req.postData() ?? '{}').campaign_name;
			fake.campaigns.push({ id: MINE, name, is_public: false });
			fake.members.push({ campaign_id: MINE, user_id: 'u1', role: 'gm' }); // like real rows: one per user
			fake.gmOf.push(MINE);
			return json(MINE);
		}
		if (path.endsWith('/rpc/join_campaign')) {
			fake.joined.push(JSON.parse(req.postData() ?? '{}').invite_code);
			fake.campaigns.push({ id: MINE, name: 'Friend Game', is_public: false });
			fake.members.push({ campaign_id: MINE, user_id: 'u1', role: 'player' });
			return json(MINE);
		}
		if (path.endsWith('/campaign_invites')) return json({ code: 'secret-code' });
		if (path.endsWith('/campaign_members')) return json(matching(fake.members, url));
		if (path.endsWith('/campaigns') && req.method() === 'PATCH') {
			if (fake.rejectUploads) return json({ message: 'denied' }, 403);
			fake.uploads = JSON.parse(req.postData() ?? '{}').players_upload_maps;
			return json(null, 204);
		}
		if (path.endsWith('/campaigns') && url.searchParams.get('select') === 'players_upload_maps')
			return json({ players_upload_maps: fake.uploads ?? false });
		if (path.endsWith('/campaigns')) {
			const single = req.headers().accept?.includes('vnd.pgrst.object');
			return json(single ? fake.campaigns.at(-1) : fake.campaigns);
		}
		if (path.endsWith('/lore_entries')) {
			if (req.method() === 'GET') {
				fake.loreRequests.push(url.searchParams.get('campaign_id') ?? '');
				return json([]);
			}
			const row = { id: 'e1', summary: '', body: '', created_at: '', updated_at: '', ...JSON.parse(req.postData() ?? '{}') };
			fake.loreInserts.push(row);
			return json(row, 201);
		}
		return json([]);
	});
}

async function signedIn(page: Page) {
	await page.addInitScript((ref) => {
		// Once per tab, so a reload after signing out stays signed out.
		if (sessionStorage.getItem('test-signed-in')) return;
		sessionStorage.setItem('test-signed-in', '1');
		const now = Math.floor(Date.now() / 1000);
		localStorage.setItem(
			`sb-${ref}-auth-token`,
			JSON.stringify({
				access_token: 'test-token',
				refresh_token: 'test-refresh',
				token_type: 'bearer',
				expires_in: 3600,
				expires_at: now + 3600,
				user: { id: 'u1', aud: 'authenticated', email: 'gm@example.com', app_metadata: {}, user_metadata: {}, created_at: '' }
			})
		);
	}, REF);
}

const fresh = (): Fake => ({
	campaigns: [{ id: VOYAGE, name: 'Voyage City', is_public: true }],
	members: [],
	gmOf: [],
	loreRequests: [],
	loreInserts: [],
	joined: []
});

test('no account: Voyage City is the default, and creating needs sign-in', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.goto('/lore');
	await expectNoCampaign(page, 'Voyage City'); // browsing, not a member: no shortcuts (#214)
	await expect.poll(() => fake.loreRequests.at(-1)).toBe(`eq.${VOYAGE}`);
	await page.goto('/campaigns');
	// The header says where you are; switching and starting live under ALL CAMPAIGNS on a phone.
	const hero = page.getByRole('region', { name: 'Current campaign' });
	await expect(hero).toContainText("YOU'RE BROWSING");
	await expect(hero).toContainText('Voyage City');
	await expect(page.getByRole('navigation', { name: 'Game tools' })).toHaveCount(0);
	await page.getByRole('button', { name: 'ALL CAMPAIGNS' }).click();
	await expect(page).toHaveURL(/#all$/);
	await expect(page.getByRole('button', { name: /Voyage City/ })).toContainText('CURRENT');
	await expect(page.getByRole('link', { name: 'Sign in', exact: true }).first()).toBeVisible();
	await expect(page.getByLabel('Campaign name')).toHaveCount(0);
	await expect(page.getByLabel('Invite link')).toHaveCount(0);
});

test('create a campaign: become its GM, get an invite, everything is scoped to it', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await signedIn(page);
	await page.goto('/campaigns#all');
	await page.getByLabel('Campaign name').fill('The Long Night');
	await page.getByRole('button', { name: 'CREATE' }).click();
	// Creating switches to it with a full load of /campaigns.
	await page.waitForURL((url) => url.pathname === '/campaigns' && !url.hash);
	await page.waitForLoadState('load');

	await expectCampaign(page, 'The Long Night', { gm: true });
	// THIS CAMPAIGN: you're its GM, with the game tools and the invite link.
	const hero = page.getByRole('region', { name: 'Current campaign' });
	await expect(hero).toContainText("YOU'RE IN");
	await expect(hero).toContainText('GM');
	const tools = page.getByRole('navigation', { name: 'Game tools' });
	for (const label of ['COMBAT', 'NET', 'MAP', 'LORE', 'PARTY']) await expect(tools.getByRole('link', { name: new RegExp(label) })).toBeVisible();
	await expect(page.getByLabel('Invite link')).toHaveValue(/\/join\/secret-code$/);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

	// Lore reads and writes go to this campaign.
	await page.goto('/lore/new');
	await page.getByRole('textbox').first().fill('Rooftop');
	await page.getByRole('button', { name: 'SAVE' }).click();
	await expect.poll(() => fake.loreInserts.length).toBe(1);
	expect(fake.loreInserts[0].campaign_id).toBe(MINE);
	await page.goto('/lore');
	await expect.poll(() => fake.loreRequests.at(-1)).toBe(`eq.${MINE}`);

	// It has no map yet, and doesn't show Voyage City's.
	await page.goto('/map');
	await expect(page.getByText('Upload a map below.')).toBeVisible(); // its GM can add one (#62)
	await expect(page.locator('.scene img')).toHaveCount(0);

	// Switching back works.
	await page.goto('/campaigns');
	await page.getByRole('button', { name: 'ALL CAMPAIGNS' }).click();
	await page.getByRole('button', { name: /Voyage City/ }).click();
	await expectNoCampaign(page, 'Voyage City'); // a public campaign you never joined
});

test('on a laptop THIS CAMPAIGN and ALL CAMPAIGNS sit side by side, with no tabs', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.setViewportSize({ width: 1280, height: 860 });
	await page.goto('/campaigns');
	await expect(page.getByRole('group', { name: 'Show' })).toHaveCount(0);
	const all = page.locator('section.panel').filter({ hasText: 'ALL CAMPAIGNS' });
	const start = page.locator('section.panel').filter({ hasText: 'START A CAMPAIGN' });
	await expect(all.getByRole('button', { name: /Voyage City/ })).toContainText('CURRENT');
	const hero = (await page.getByRole('region', { name: 'Current campaign' }).boundingBox())!;
	const right = (await all.boundingBox())!;
	expect(right.x).toBeGreaterThan(hero.x + 300); // the second column
	await expect(start).toBeVisible();
});

test('a map-upload setting that fails to save goes back to the saved value', async ({ page }) => {
	const fake = fresh();
	fake.uploads = true;
	await fakeSupabase(page, fake);
	await signedIn(page);
	await page.goto('/campaigns#all');
	await page.getByLabel('Campaign name').fill('The Long Night');
	await page.getByRole('button', { name: 'CREATE' }).click();
	const box = page.getByLabel('Players can upload maps');
	await expect(box).toBeChecked();

	fake.rejectUploads = true;
	await box.uncheck({ force: true });
	await expect(page.getByText('The setting could not be saved.')).toBeVisible();
	await expect(box).toBeChecked(); // players can still upload, so the box says so

	fake.rejectUploads = false;
	await box.uncheck();
	await expect(box).not.toBeChecked();
	expect(fake.uploads).toBe(false);
});

test('the phone view switches are plain buttons: Tab to one, Enter to show it', async ({ page }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.goto('/campaigns');
	const views = page.getByRole('group', { name: 'Show' });
	await expect(views.getByRole('button', { name: 'THIS CAMPAIGN' })).toHaveAttribute('aria-pressed', 'true');
	await views.getByRole('button', { name: 'THIS CAMPAIGN' }).focus();
	await page.keyboard.press('Tab');
	await expect(views.getByRole('button', { name: 'ALL CAMPAIGNS' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(views.getByRole('button', { name: 'ALL CAMPAIGNS' })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('button', { name: /Voyage City/ })).toBeVisible();
	await expect(page.getByRole('tab')).toHaveCount(0);
});

test('an invite link: asks you to sign in, then joins and switches', async ({ page, context }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	await page.goto('/join/abc123');
	await expect(page.getByText("You've been invited to a campaign.")).toBeVisible();
	expect(fake.joined).toEqual([]);

	await signedIn(page);
	await page.goto('/join/abc123');
	await expect(page.getByLabel('Campaign display name')).toHaveValue('');
	await page.getByRole('button', { name: 'SKIP FOR NOW' }).click();
	await expect(page).toHaveURL(/\/campaigns$/);
	await expectCampaign(page, 'Friend Game');
	expect(fake.joined).toEqual(['abc123']);
	await context.clearCookies();
});

test('private lore: leaves the screen and the device when a player signs out', async ({ page, context }) => {
	const fake = fresh();
	await fakeSupabase(page, fake);
	// Player, not GM, so gm.isGm stays false the whole way through.
	const secret = { id: 's1', campaign_id: MINE, slug: 'members-only', title: 'Members Only', type: 'other', summary: '', body: '', visible: true, created_at: '', updated_at: '' };
	let member = true;
	await context.route(/lore_entries/, (route) =>
		route.fulfill({ contentType: 'application/json', body: JSON.stringify(member ? [secret] : []) })
	);
	await signedIn(page);
	await page.addInitScript(
		([id]) => localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name: 'Friend Game' })),
		[MINE]
	);
	await page.goto('/lore');
	await expect(page.getByText('Members Only')).toBeVisible();
	const privateCopies = () =>
		page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cybrdek.lore.v1:')));
	expect(await privateCopies()).toHaveLength(1);

	// Sign out in a second tab: this tab has to notice by itself.
	member = false;
	const other = await context.newPage();
	await other.goto('/account');
	await other.getByRole('button', { name: 'SIGN OUT' }).click();
	await expect(page.getByText('Members Only')).toHaveCount(0);
	expect(await privateCopies()).toEqual([]);
	await other.close();
});
