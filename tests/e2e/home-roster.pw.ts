import { test, expect, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
const AUTH = 'sb-hntlvhspyllaaidvxlox-auth-token';
const USER = '10000000-0000-4000-8000-000000000001';
const GAME = '00000000-0000-4000-8000-000000000002';
const runner = (id: string, name: string, role = 'solo') => ({ id, name, rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 7, DEX: 6, TECH: 5, COOL: 6, WILL: 6, LUCK: 6, MOVE: 6, BODY: 6, EMP: 5 },
	skills: {}, extra: { role, roleRank: 4, currentHp: 17 } });
const session = (id: string) => ({ access_token: `token-${id}`, refresh_token: 'refresh', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 3600,
	user: { id, aud: 'authenticated', email: `${id}@example.com`, app_metadata: {}, user_metadata: {}, created_at: '' } });

// Home's dashboard is for signed-in players (signed out shows only the splash, #198).
async function setup(page: Page, owner: string | null = USER, isGm = false) {
	const data = [runner('vex', 'Vex'), runner('rook?version=1#copy', 'Rook', 'tech')];
	const cloud = data.map((data, i) => ({ id: data.id, user_id: owner, data, campaign_id: i ? null : GAME, updated_at: 1000 + i, deleted_at: null }));
	const writes: string[] = [];
	await page.context().route(/supabase\.co/, async route => {
		const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
		const json = (value: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(value) });
		if (req.method() !== 'GET' && !path.includes('/rpc/is_') && !path.includes('/rpc/my_characters') && !path.includes('/rpc/discord_enabled')) writes.push(path);
		if (path.endsWith('/rpc/is_campaign_gm')) return json(isGm);
		if (path.endsWith('/rpc/is_campaign_member')) return json(!!owner);
		if (path.endsWith('/rpc/save_character')) {
			const body = JSON.parse(req.postData() ?? '{}');
			const row = cloud.find(row => row.id === body.character_id);
			if (row) Object.assign(row, { data: body.character_data, updated_at: body.saved_at, deleted_at: body.removed_at });
			return json(body.saved_at);
		}
		if (path.endsWith('/rpc/my_characters')) return json(owner ? cloud : []);
		if (path.endsWith('/characters')) return json(cloud);
		if (path.endsWith('/campaigns')) return json([{ id: GAME, name: 'Midnight Table', is_public: false }]);
		if (path.endsWith('/campaign_members')) return json([{ campaign_id: GAME, role: isGm ? 'gm' : 'player', display_name: 'Runner' }]);
		if (path.endsWith('/campaign_rolls')) return json([{ id: 'roll-1', campaign_id: GAME, user_id: USER, roller_name: 'Vex', label: 'Latest Handgun', kind: 'skill', result: { rolls: [7], modifier: 8, total: 15 }, rolled_at: new Date().toISOString(), sequence: 1, hidden: false }]);
		return json(path.includes('/auth/') ? {} : []);
	});
	await page.addInitScript(({ owner, auth, game, authSession }) => {
		if (sessionStorage.getItem('home-roster-seeded')) return;
		sessionStorage.setItem('home-roster-seeded', '1');
		if (owner) localStorage.setItem(auth, JSON.stringify(authSession));
		localStorage.setItem('cybrdek:campaign', JSON.stringify({ id: game, name: 'Midnight Table' }));
		localStorage.setItem('cybrdek:rolls', JSON.stringify([{ id: 'local-roll', at: Date.now(), label: 'Local d6', kind: 'dice', result: { rolls: [4], modifier: 0, total: 4 } }]));
	}, { owner, auth: AUTH, game: GAME, authSession: session(owner ?? USER) });
	await page.goto('/characters');
	await expect(page.getByRole('heading', { name: 'CHARACTERS', exact: true })).toBeVisible();
	await page.evaluate(({ data, owner }) => new Promise<void>((resolve, reject) => {
		const req = indexedDB.open('cybrdek'); req.onerror = () => reject(req.error);
		req.onsuccess = () => {
			const db = req.result; const tx = db.transaction('characters', 'readwrite');
			data.forEach((row, i) => tx.objectStore('characters').put({ ...row, updatedAt: 1000 + i, ...(owner ? { ownerId: owner, dirty: false, remoteAt: 1000 + i } : {}) }));
			tx.oncomplete = () => { db.close(); resolve(); };
		};
	}), { data, owner });
	return { data, writes };
}

for (const width of [390, 1280]) {
	test(`home resume choice and result-first controls at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		const fake = await setup(page);
		await page.goto('/');
		const card = page.getByRole('region', { name: 'Your character', exact: true });
		await expect(card).toContainText('Rook');
		await expect(card.getByRole('link', { name: 'SHEET →', exact: true })).toHaveClass(/primary/);
		await card.getByText('SWITCH RUNNER', { exact: true }).click();
		await card.getByLabel('Resume runner').selectOption('vex');
		await expect(card).toContainText('Vex');
		await expect(card.getByText('SWITCH RUNNER', { exact: true })).toBeFocused();
		await page.reload();
		await expect(card).toContainText('Vex');
		await expect(card.getByRole('link', { name: 'SHEET →', exact: true })).toHaveAttribute('href', '/characters/vex');
		const log = page.locator('section.panel').filter({ hasText: 'ROLL LOG' });
		await expect(log.locator('li.latest')).toContainText('Latest Handgun'); // signed in: the campaign's latest result first
		await expect(log.getByRole('button', { name: 'CLEAR', exact: true })).not.toBeVisible();
		const settings = log.getByText('ROLL LOG SETTINGS', { exact: true });
		expect((await settings.boundingBox())!.y).toBeGreaterThan((await log.locator('li').first().boundingBox())!.y);
		await settings.click();
		await log.getByRole('button', { name: 'DEVICE', exact: true }).click();
		await expect(log.locator('li.latest')).toContainText('Local d6');
		await log.getByRole('button', { name: 'CLEAR', exact: true }).click();
		await log.getByRole('button', { name: 'NO', exact: true }).click();
		await expect(log.locator('li')).toHaveCount(1);
		await expect(page.getByRole('region', { name: 'NEXT UP' }).getByRole('link', { name: /^MAP/ })).toHaveAttribute('href', '/map');
		for (const target of await card.locator('a, summary').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		expect(fake.writes).toEqual([]);
		await page.screenshot({ path: info.outputPath(`home-${width}.png`), fullPage: true });
	});

	test(`roster summaries and OPEN-first actions at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await setup(page, USER);
		await page.reload();
		const vex = page.locator('article.character-row').filter({ has: page.locator('a[href="/characters/vex"]') });
		await expect(vex).toContainText('Solo 4');
		await expect(vex).toContainText('17 / 40 HP');
		await expect(vex.locator('.campaign')).toHaveText('Midnight Table');
		const rows = page.locator('article.character-row');
		await expect(rows).toHaveCount(2);
		const open = vex.getByRole('link', { name: 'OPEN', exact: true });
		expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		if (width >= 1000) {
			expect((await rows.first().boundingBox())!.width).toBeGreaterThan(1100);
			const x = await rows.getByRole('link', { name: 'OPEN', exact: true }).evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().x));
			expect(Math.abs(x[0] - x[1])).toBeLessThan(1);
		} else expect((await vex.getByRole('button', { name: 'DELETE', exact: true }).boundingBox())!.y).toBeGreaterThanOrEqual((await open.boundingBox())!.y + 44);
		await vex.getByRole('button', { name: 'RENAME', exact: true }).click();
		await vex.getByLabel('HANDLE').fill('Vex renamed');
		await vex.getByRole('button', { name: 'SAVE', exact: true }).click();
		await expect(vex.getByRole('heading', { name: 'Vex renamed', exact: true })).toBeVisible();
		const renamed = vex;
		await expect(renamed).toContainText('17 / 40 HP');
		await renamed.getByRole('button', { name: 'DELETE', exact: true }).click();
		await renamed.getByRole('button', { name: 'NO', exact: true }).click();
		await expect(renamed.getByRole('link', { name: 'OPEN', exact: true })).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		await page.screenshot({ path: info.outputPath(`roster-${width}.png`), fullPage: true });
	});
}

test('GM task leads with combat while the latest campaign result precedes settings', async ({ page }) => {
	await setup(page, USER, true);
	await page.goto('/');
	const next = page.getByRole('region', { name: 'NEXT UP' });
	await expect(next.getByRole('link', { name: 'RUN COMBAT →' })).toHaveAttribute('href', '/combat');
	await expect(next.locator('a.primary')).toHaveCount(1);
	const log = page.locator('section.panel').filter({ hasText: 'ROLL LOG' });
	await expect(log.locator('li.latest')).toContainText('Latest Handgun');
	await expect(log.getByRole('button', { name: 'DEVICE', exact: true })).not.toBeVisible();
	await log.getByText('ROLL LOG SETTINGS', { exact: true }).click();
	await log.getByLabel('HIDE MY NEXT ROLLS (GM ONLY)').check();
	await log.getByRole('button', { name: 'DEVICE', exact: true }).click();
	await expect(log.locator('li.latest')).toContainText('Local d6');
	await log.getByRole('button', { name: 'CLEAR', exact: true }).click();
	await log.getByRole('button', { name: 'YES', exact: true }).click();
	await expect(log.getByText('No rolls yet.', { exact: true })).toBeVisible();
});


test('a deleted resume choice falls back to an available runner', async ({ page }) => {
	await setup(page);
	await page.goto('/');
	const card = page.getByRole('region', { name: 'Your character' });
	await card.getByText('SWITCH RUNNER', { exact: true }).click();
	await card.getByLabel('Resume runner').selectOption('vex');
	await page.goto('/characters');
	const vex = page.locator('article.character-row').filter({ has: page.locator('a[href="/characters/vex"]') });
	await vex.getByRole('button', { name: 'DELETE', exact: true }).click();
	await vex.getByRole('button', { name: 'YES', exact: true }).click();
	await expect(vex).toHaveCount(0);
	await page.goto('/');
	await expect(card).toContainText('Rook');
	await expect(card.getByRole('link', { name: 'SHEET →', exact: true })).toHaveAttribute('href', '/characters/rook%3Fversion%3D1%23copy');
});

test('signed-out Home and roster do not retain the account runner or campaign summary', async ({ page }) => {
	await setup(page, USER);
	await page.goto('/');
	await expect(page.getByRole('region', { name: 'Your character' })).toContainText('Rook');
	await page.goto('/account');
	await page.getByRole('button', { name: 'SIGN OUT', exact: true }).click();
	await expect(page.getByRole('link', { name: 'SIGN IN', exact: true })).toBeVisible();
	await page.goto('/');
	await expect(page.getByRole('region', { name: /Characters, and Campaigns in one Place/ })).toBeVisible(); // the splash, and nothing of the account
	await expect(page.getByRole('region', { name: 'Your character' })).toHaveCount(0);
	await page.goto('/characters');
	await expect(page.locator('article.character-row')).toHaveCount(0);
});

test('a stalled GM check never hides the runners already on this device', async ({ page }) => {
	await setup(page, USER);
	// Registered last, so it wins: the GM lookup never answers (bad venue wifi).
	await page.context().route(/\/rpc\/is_campaign_gm/, () => {});
	await page.goto('/');
	await expect(page.getByRole('region', { name: 'Your character' })).toContainText('Rook', { timeout: 5000 });
	await page.goto('/characters');
	await expect(page.locator('article.character-row')).toHaveCount(2, { timeout: 5000 });
});

test('long names and unknown HP fit phone and laptop without invented values', async ({ page }) => {
	await setup(page);
	await page.evaluate(() => new Promise<void>(resolve => {
		const req = indexedDB.open('cybrdek'); req.onsuccess = () => {
			const db = req.result; const tx = db.transaction('characters', 'readwrite'); const table = tx.objectStore('characters');
			const get = table.get('vex'); get.onsuccess = () => table.put({ ...get.result, name: 'W'.repeat(100), stats: {}, updatedAt: 3000 });
			tx.oncomplete = () => { db.close(); resolve(); };
		};
	}));
	for (const width of [390, 1280]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto('/characters');
		await expect(page.locator('article.character-row').filter({ hasText: 'W'.repeat(100) })).toContainText('HP —');
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		await page.goto('/');
		await expect(page.getByRole('region', { name: 'Your character' })).toContainText('Rook');
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	}
});
