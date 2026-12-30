import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { campaignUrl, VOYAGE } from './campaign-access.ts';
import { openSection } from './sheet.ts';

// The login lasts an hour, and renewing it needs a connection. A sheet at the
// table must keep working without one (#228). Supabase is faked; its own client
// code, which decides when a login is over, is real.
const KEY = 'sb-hntlvhspyllaaidvxlox-auth-token';
const user = (id: string) => ({ id, aud: 'authenticated', email: `${id}@example.com`, app_metadata: {}, user_metadata: {}, created_at: '' });
const login = (id: string, seconds: number, refresh = `refresh-${id}`) => ({
	access_token: `token-${id}`, refresh_token: refresh, token_type: 'bearer',
	expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + seconds, user: user(id)
});
const EXPIRED = -600;

interface Net {
	/** What renewing the login does. */
	renew: 'offline' | 'ok' | 'revoked';
	/** Everything but the login: false fails every request. */
	online: boolean;
	/** While set, a renewal or a server sign-out waits for it. */
	gate?: Promise<void>;
	renewals: number;
	logouts: number;
	saves: { id: string; humanity: unknown }[];
	/** Campaign requests, as `path as-token`, while online. */
	asked: string[];
}
const net = (over: Partial<Net> = {}): Net => ({ renew: 'offline', online: false, renewals: 0, logouts: 0, saves: [], asked: [], ...over });

async function fake(context: BrowserContext, state: Net) {
	await context.route(/supabase\.co/, async (route) => {
		const url = new URL(route.request().url());
		const body = JSON.parse(route.request().postData() ?? '{}');
		const json = (value: unknown, status = 200) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) }).catch(() => {}); // the page may have gone
		if (url.pathname.endsWith('/auth/v1/token')) {
			if (url.searchParams.get('grant_type') === 'password') return json(login(body.email.split('@')[0], 3600));
			state.renewals++;
			const { renew } = state;
			await state.gate;
			if (renew === 'offline') return route.abort();
			if (renew === 'revoked') return json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }, 400);
			return json(login('u1', 3600, 'refresh-new'));
		}
		if (url.pathname.endsWith('/auth/v1/logout')) {
			state.logouts++;
			await state.gate;
			return json({});
		}
		if (!state.online) return route.abort();
		const path = url.pathname.split('/').pop()!;
		if (/campaign/.test(path)) state.asked.push(path);
		// Like the real server: asked as nobody, you're in no campaigns.
		const known = route.request().headers().authorization?.includes('token-u1');
		if (path === 'join_campaign') return known ? json(VOYAGE) : json({ code: '42501', message: 'Sign in first.' }, 403);
		if (path === 'campaign_members' && url.searchParams.get('select') === 'role') return json(known ? { role: 'player' } : null);
		if (path === 'campaigns' && url.searchParams.get('select') === 'name') return json(known ? { name: 'Crew' } : null);
		if (path === 'campaigns' && url.searchParams.get('select')?.startsWith('id')) return json({ id: VOYAGE, name: 'Crew', is_public: false });
		if (url.pathname.endsWith('/rpc/save_character')) {
			state.saves.push({ id: body.character_id, humanity: body.character_data.extra.humanity });
			return json(body.saved_at);
		}
		return json([]);
	});
}

const row = (id: string, dirty: boolean) => ({
	id, name: id === 'chrome' ? 'Chrome' : 'Spare', rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 7, DEX: 6, TECH: 5, COOL: 6, WILL: 6, LUCK: 6, MOVE: 6, BODY: 6, EMP: 5 },
	skills: {}, extra: { role: 'solo', roleRank: 4, humanity: 10 },
	updatedAt: 1, remoteAt: 1, ownerId: 'u1', dirty, rev: id
});

/** Put u1's login (this many seconds from expiry) and characters on the device. */
async function seed(page: Page, seconds: number, rows = [row('chrome', false)]) {
	await page.goto('/rules');
	await page.goto('/characters'); // makes the database
	await expect(page.getByRole('heading', { name: 'CHARACTERS' })).toBeVisible();
	await page.evaluate(
		([key, value, list]) =>
			new Promise<void>((resolve, reject) => {
				localStorage.setItem(key as string, JSON.stringify(value));
				const open = indexedDB.open('cybrdek');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const tx = open.result.transaction('characters', 'readwrite');
					for (const item of list as unknown[]) tx.objectStore('characters').put(item);
					tx.oncomplete = () => { open.result.close(); resolve(); };
				};
			}),
		[KEY, login('u1', seconds), rows] as const
	);
}

const stored = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<{ id: string; owner?: string; humanity: number }[]>((resolve, reject) => {
				const open = indexedDB.open('cybrdek');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const all = open.result.transaction('characters').objectStore('characters').getAll();
					all.onsuccess = () => {
						open.result.close();
						resolve(all.result.map((r) => ({ id: r.id, owner: r.ownerId, humanity: r.extra.humanity })));
					};
				};
			})
	);
const signedInAs = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.user.id ?? null, KEY);

const humanity = (page: Page) => page.locator('.humanity .value');

/** Raise Humanity on the open sheet and check it's saved at once, as u1's one Chrome. */
async function therapy(page: Page) {
	await openSection(page, 'CYBERWARE & HUMANITY');
	const before = Number(await humanity(page).innerText());
	await page.getByRole('button', { name: 'STANDARD · 2d6' }).click();
	await expect(humanity(page)).not.toHaveText(String(before));
	const after = Number(await humanity(page).innerText());
	await expect.poll(() => stored(page), { timeout: 1500 }).toContainEqual({ id: 'chrome', owner: 'u1', humanity: after });
	return after;
}

test('offline with an expired login, a sheet opens, saves and reloads at once, and never splits', async ({ page, context }) => {
	await fake(context, net());
	await seed(page, EXPIRED);
	await page.goto('/characters/chrome');
	await expect(page.getByRole('heading', { name: 'Chrome' })).toBeVisible({ timeout: 3000 });
	const after = await therapy(page);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Chrome' })).toBeVisible({ timeout: 3000 });
	await openSection(page, 'CYBERWARE & HUMANITY');
	await expect(humanity(page)).toHaveText(String(after));
	expect(await stored(page)).toEqual([{ id: 'chrome', owner: 'u1', humanity: after }]);
});

test('starting offline shows your characters, keeps them once Supabase gives up, and syncs one copy on reconnecting', async ({ page, context }) => {
	const state = net();
	await fake(context, state);
	await seed(page, EXPIRED, [row('chrome', false), row('spare', false)]);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toBeVisible({ timeout: 3000 });
	// Supabase retries for up to half a minute, then reports no session.
	await page.goto('/characters');
	await expect(page.getByText(/offline/i).first()).toBeVisible({ timeout: 40_000 });
	await expect(page.getByText('Chrome').first()).toBeVisible();
	expect((await stored(page)).map((r) => r.id)).toEqual(['chrome', 'spare']);
	await page.goto('/characters/chrome');
	const after = await therapy(page);

	Object.assign(state, { renew: 'ok', online: true });
	await page.reload();
	await expect.poll(() => state.saves).toEqual([{ id: 'chrome', humanity: after }]);
});

test("a slow login renewal doesn't hold up a save", async ({ page, context }) => {
	let release!: () => void;
	const state = net({ renew: 'ok', online: true, gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, EXPIRED);
	await page.goto('/characters/chrome');
	const after = await therapy(page);
	expect(state.saves).toEqual([]); // the cloud waits for the login
	release();
	await expect.poll(() => state.saves.at(-1)).toEqual({ id: 'chrome', humanity: after });
});

test('a login the server has ended signs you out', async ({ page, context }) => {
	await fake(context, net({ renew: 'revoked' }));
	await seed(page, EXPIRED, [row('chrome', false), row('spare', true)]);
	await page.goto('/characters');
	await expect(page.getByRole('link', { name: 'SIGN IN', exact: true }).first()).toBeVisible();
	expect(await signedInAs(page)).toBeNull();
	// Synced copies go; an edit the cloud hasn't got waits for its owner.
	await expect.poll(async () => (await stored(page)).map((r) => r.id)).toEqual(['spare']);
	await expect(page.getByText('Spare')).toHaveCount(0);
});

test('signing out works offline with an expired login, and a renewal that lands later stays signed out', async ({ page, context }) => {
	let release!: () => void;
	const state = net({ renew: 'ok', gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, EXPIRED, [row('chrome', true)]);
	await page.goto('/account');
	await page.locator('main').getByRole('button', { name: 'SIGN OUT' }).click();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible({ timeout: 8000 });
	expect(state.renewals).toBe(1);
	release();
	await page.waitForTimeout(500);
	expect(await signedInAs(page)).toBeNull();
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
	expect((await stored(page)).map((r) => r.id)).toEqual(['chrome']); // unsynced: kept for u1
});

async function logInAs(page: Page, id: string) {
	await page.getByLabel('Email').fill(`${id}@example.com`);
	await page.getByLabel('Password', { exact: true }).fill('right-password');
	await page.getByRole('button', { name: 'LOG IN', exact: true }).click();
}

test("the last account's rejected renewal can't sign the next one out", async ({ page, context }) => {
	let release!: () => void;
	const state = net({ renew: 'revoked', gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, EXPIRED);
	await page.goto('/account');
	await page.locator('main').getByRole('button', { name: 'SIGN OUT' }).click();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible({ timeout: 8000 });
	await logInAs(page, 'u2');
	await expect.poll(() => signedInAs(page)).toBe('u2');
	release();
	await page.waitForTimeout(500);
	expect(await signedInAs(page)).toBe('u2');
	await expect(page.locator('main').getByText('u2@example.com').first()).toBeVisible();
});

test("a slow sign-out on the server can't sign the next account out", async ({ page, context }) => {
	let release!: () => void;
	const state = net({ online: true, gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, 3600);
	await page.goto('/account');
	await page.locator('main').getByRole('button', { name: 'SIGN OUT' }).click();
	await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible({ timeout: 8000 });
	await expect.poll(() => state.logouts).toBe(1); // the server is still told
	await logInAs(page, 'u2');
	await expect.poll(() => signedInAs(page)).toBe('u2');
	release();
	await page.waitForTimeout(500);
	expect(await signedInAs(page)).toBe('u2');
});

for (const [how, change] of [
	['signing out', (key: string) => localStorage.removeItem(key)],
	['clearing the site data', () => localStorage.clear()]
] as const) {
	test(`${how} in another tab closes an open sheet here, offline too`, async ({ page, context }) => {
		await fake(context, net());
		await seed(page, EXPIRED);
		await page.goto('/characters/chrome');
		await expect(page.getByRole('heading', { name: 'Chrome' })).toBeVisible();
		const other = await context.newPage();
		await other.goto('/rules');
		await other.evaluate(change, KEY);
		await expect(page.getByText('NOT FOUND')).toBeVisible();
	});
}

test('an invite waits for the login to be confirmed, then joins once', async ({ page, context }) => {
	let release!: () => void;
	const state = net({ renew: 'ok', online: true, gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, EXPIRED);
	await page.goto('/join/abc123');
	await expect.poll(() => state.renewals).toBeGreaterThan(0);
	state.asked = [];
	await page.waitForTimeout(500);
	expect(state.asked).toEqual([]);
	await expect(page.getByRole('alert')).toHaveCount(0);
	release();
	await expect(page.getByLabel('Campaign display name')).toBeVisible();
	expect(state.asked.filter((path) => path === 'join_campaign')).toHaveLength(1);
});

test("a campaign isn't refused, or forgotten, because the login couldn't be renewed", async ({ page, context }) => {
	// The awkward case: the login server can't be reached, but the database can.
	const state = net({ online: true });
	await fake(context, state);
	await seed(page, EXPIRED);
	const membership = `cybrdek:offline-membership:u1:${VOYAGE}`;
	await page.evaluate((key) => localStorage.setItem(key, 'player'), membership);
	await page.goto(campaignUrl('lore'));
	await expect(page.getByRole('heading', { name: 'LORE' }).first()).toBeVisible({ timeout: 40_000 });
	expect(state.asked).not.toContain('campaign_members');
	expect(await page.evaluate((key) => localStorage.getItem(key), membership)).toBe('player');
});

test('Home shows your last campaign once a slow login is confirmed', async ({ page, context }) => {
	let release!: () => void;
	const state = net({ renew: 'ok', online: true, gate: new Promise((done) => (release = done)) });
	await fake(context, state);
	await seed(page, EXPIRED);
	await page.evaluate((id) => localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name: 'Crew' })), VOYAGE);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toBeVisible();
	await expect(page.getByText('Last opened: Crew')).toHaveCount(0);
	release();
	await expect(page.getByText('Last opened: Crew')).toBeVisible();
});

test("switching account in another tab takes the last account's campaigns off screen at once", async ({ page, context }) => {
	const state = net({ online: true });
	await fake(context, state);
	await context.route(/\/rest\/v1\/(campaigns|campaign_members)\?/, (route) => {
		if (!route.request().headers().authorization?.includes('token-u1')) return route.abort();
		const row = { id: VOYAGE, campaign_id: VOYAGE, name: 'Crew of u1', is_public: false, role: 'gm', user_id: 'u1' };
		return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([row]) });
	});
	await seed(page, 3600);
	await page.goto('/campaigns');
	const main = page.locator('main');
	await expect(main.getByText('Crew of u1')).toBeVisible();
	await expect(main.getByRole('button', { name: /CREATE|START/ })).toBeVisible();
	const other = await context.newPage();
	await other.goto('/rules');
	// An expired login that can't be renewed: it stays unconfirmed.
	await other.evaluate(([key, value]) => localStorage.setItem(key, value), [KEY, JSON.stringify(login('u2', EXPIRED))]);
	await expect(main.getByText('Crew of u1')).toHaveCount(0);
	await expect(page.getByText('Crew of u1')).toHaveCount(0);
	await expect(main.getByRole('button', { name: /CREATE|START/ })).toBeDisabled();
});
