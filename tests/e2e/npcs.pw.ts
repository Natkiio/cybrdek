import { openAs, campaignUrl } from './campaign-access.ts';
import { expect, test } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { newEncounter, type Encounter } from '../../src/lib/combat/encounter.ts';

test('GM manages private NPC sheets and adds a saved sheet to a fight at phone width', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
	await signedIn(context);
	let rows: Record<string, unknown>[] = [];
	let nextId = 0;
	let fight: { id: string | null; revision: number; ended: boolean; encounter: Encounter } =
		{ id: null, revision: 0, ended: false, encounter: newEncounter() };
	await context.route(/supabase\.co/, (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const data = JSON.parse(request.postData() ?? '{}');
		const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
		if (url.pathname.endsWith('/rpc/is_campaign_gm')) return json(true);
		if (url.pathname.endsWith('/rpc/campaign_encounter_view')) return json({ ...fight, canManage: true });
		if (url.pathname.endsWith('/rpc/save_campaign_encounter')) {
			fight = { id: fight.id ?? 'fight-1', revision: fight.revision + 1, ended: data.finish, encounter: data.snapshot };
			return json({ ...fight, canManage: true });
		}
		if (url.pathname.endsWith('/gm_npcs')) {
			if (request.method() === 'GET') return json(rows);
			if (request.method() === 'POST') {
				const row = { ...data, id: `npc-${++nextId}`, owner_id: 'runner', created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
				rows = [row, ...rows]; return json(row);
			}
			const id = url.searchParams.get('id')?.replace('eq.', '');
			if (request.method() === 'PATCH') {
				rows = rows.map((row) => row.id === id ? { ...row, ...data } : row);
				return json(rows.find((row) => row.id === id));
			}
			if (request.method() === 'DELETE') { rows = rows.filter((row) => row.id !== id); return json(null); }
		}
		return route.fallback();
	});
	await openAs(context, { role: 'gm' });
	const page = await context.newPage();
	try {
		await page.goto(campaignUrl('npcs'));
		await expect(page.getByRole('heading', { name: 'NPCS', exact: true })).toBeVisible();
		await page.getByLabel('NAME').fill('My Lookout');
		await page.getByLabel('REF', { exact: true }).fill('9');
		await page.getByLabel('HP', { exact: true }).fill('42');
		await page.getByLabel('SP BODY').fill('7');
		await page.getByLabel('WEAPONS').fill('Custom crossbow');
		await page.getByRole('button', { name: 'SAVE NPC' }).click();
		await expect(page.getByRole('status')).toHaveText('SAVED');
		await page.getByLabel('ROLE').fill('Scout');
		await page.getByRole('button', { name: 'SAVE NPC' }).click();
		await expect.poll(() => rows[0]?.role).toBe('Scout');
		await page.getByRole('button', { name: 'DUPLICATE' }).click();
		await expect(page.getByRole('region', { name: 'Saved NPCs' }).getByRole('button')).toHaveCount(2);
		await page.getByRole('button', { name: 'DELETE', exact: true }).click();
		await page.getByRole('button', { name: 'CONFIRM DELETE' }).click();
		await expect(page.getByRole('region', { name: 'Saved NPCs' }).getByRole('button')).toHaveCount(1);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

		await page.goto(campaignUrl('combat'));
		await page.getByRole('button', { name: 'NEW ENCOUNTER' }).click();
		await expect(page.getByText('FROM MY NPCS')).toBeVisible();
		await page.getByLabel('SAVED NPC').selectOption({ label: 'My Lookout' });
		await page.getByRole('button', { name: 'ADD SAVED NPC' }).click();
		await expect.poll(() => fight.encounter.combatants[0]?.name).toBe('My Lookout');
		expect(fight.encounter.combatants[0]).toMatchObject({ ref: 9, hp: 42, maxHp: 42 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	} finally { await context.close(); }
});

test('players who run no campaign get no NPCS link', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
	await signedIn(context); // is_campaign_gm answers false
	await openAs(context);
	const page = await context.newPage();
	try {
		await page.goto('/characters');
		await expect(page.getByRole('heading', { name: 'CHARACTERS' })).toBeVisible();
		await page.getByRole('button', { name: 'CAMPAIGNS', exact: true }).click();
		await expect(page.getByRole('link', { name: 'YOUR CAMPAIGNS', exact: true })).toBeVisible();
		await expect(page.locator('a[href="/npcs"]')).toHaveCount(0);
		await page.goto(campaignUrl('npcs'));
		await expect(page.getByText('NPC quick sheets are available to the GM.')).toBeVisible();
	} finally { await context.close(); }
});
