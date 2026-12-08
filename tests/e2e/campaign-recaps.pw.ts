import { expect, test, type BrowserContext } from '@playwright/test';
import { signedIn } from './signed-in.ts';

// #83: the GM writes short recaps; members read them as a timeline with lore links.
const lore = [
	{ id: 'l1', slug: 'topazs-bar', title: "Topaz's Bar", type: 'location', summary: '', body: '', visible: true, created_at: '', updated_at: '' },
	{ id: 'l2', slug: 'the-mole', title: 'The Mole', type: 'character', summary: '', body: '', visible: false, created_at: '', updated_at: '' }
];

async function mockCloud(context: BrowserContext, isGm: boolean, rows: Record<string, unknown>[]) {
	let next = rows.length;
	await context.route(/supabase\.co/, (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
		if (url.pathname.endsWith('/rpc/is_campaign_gm')) return json(isGm);
		// RLS: players only get visible lore back.
		if (url.pathname.endsWith('/lore_entries')) return json(isGm ? lore : lore.filter((entry) => entry.visible));
		if (!url.pathname.endsWith('/campaign_recaps')) return route.fallback();
		const data = JSON.parse(request.postData() ?? '{}');
		const id = url.searchParams.get('id')?.replace('eq.', '');
		if (request.method() === 'GET') return json(rows);
		if (request.method() === 'POST') {
			const row = { ...data, id: `recap-${++next}`, author: 'runner', created_at: `2026-12-07T10:0${next}:00Z`, updated_at: '' };
			rows.push(row);
			return json(row);
		}
		if (request.method() === 'PATCH') {
			const row = rows.find((item) => item.id === id);
			Object.assign(row ?? {}, data);
			return json(row);
		}
		if (request.method() === 'DELETE') {
			rows.splice(rows.findIndex((item) => item.id === id), 1);
			return json(null);
		}
		return route.fallback();
	});
}

test('the GM writes, edits and deletes recaps with lore links at phone width', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
	await signedIn(context);
	const rows: Record<string, unknown>[] = [];
	await mockCloud(context, true, rows);
	const page = await context.newPage();
	try {
		await page.goto('/campaigns');
		await page.getByRole('link', { name: 'TIMELINE' }).click();
		await expect(page.getByRole('heading', { name: 'TIMELINE', level: 1 })).toBeVisible();
		await expect(page.getByText('No recaps yet.')).toBeVisible();

		await page.getByRole('button', { name: '+ NEW RECAP' }).click();
		await page.getByLabel('SESSION DATE').fill('2026-12-05');
		await page.getByLabel('TITLE').fill('Session 2: The drop');
		await page.getByLabel('WHAT HAPPENED').fill('The crew met a fixer at');
		await page.getByLabel('Lore entry to link').selectOption('topazs-bar');
		await page.getByRole('button', { name: 'LINK LORE' }).click();
		await expect(page.getByLabel('WHAT HAPPENED')).toHaveValue("The crew met a fixer at [[Topaz's Bar]]");
		await page.getByRole('button', { name: 'SAVE RECAP' }).click();
		await expect(page.getByRole('link', { name: "Topaz's Bar" })).toHaveAttribute('href', '/lore/topazs-bar');

		// An earlier session lands above it: the timeline is chronological.
		await page.getByRole('button', { name: '+ NEW RECAP' }).click();
		await page.getByLabel('SESSION DATE').fill('2026-11-28');
		await page.getByLabel('TITLE').fill('Session 1');
		await page.getByRole('button', { name: 'SAVE RECAP' }).click();
		const titles = page.getByRole('list', { name: 'Campaign timeline' }).getByRole('heading');
		await expect(titles).toHaveText(['Session 1', 'Session 2: The drop']);
		await page.getByLabel('NEWEST FIRST').check();
		await expect(titles).toHaveText(['Session 2: The drop', 'Session 1']);

		await page.getByRole('button', { name: 'Edit Session 1' }).click();
		await page.getByLabel('TITLE').fill('Session 1: Pilot');
		await page.getByRole('button', { name: 'SAVE RECAP' }).click();
		await expect.poll(() => rows.find((row) => row.session_date === '2026-11-28')?.title).toBe('Session 1: Pilot');

		await page.getByRole('button', { name: 'Delete Session 1: Pilot' }).click();
		await page.getByRole('button', { name: 'CONFIRM DELETE' }).click();
		await expect(titles).toHaveText(['Session 2: The drop']);
		expect(rows).toHaveLength(1);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	} finally {
		await context.close();
	}
});

test('players read the timeline without editing and without hidden lore links', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
	await signedIn(context);
	await mockCloud(context, false, [{
		id: 'r1', campaign_id: 'c', author: 'gm', session_date: '2026-12-05', title: 'Session 2',
		body: "We drank at [[Topaz's Bar]] and [[The Mole]] watched. <img src=x onerror=\"window.pwned=1\">",
		created_at: '2026-12-05T22:00:00Z', updated_at: ''
	}]);
	const page = await context.newPage();
	try {
		await page.goto('/campaigns/recaps');
		await expect(page.getByRole('heading', { name: 'Session 2' })).toBeVisible();
		await expect(page.getByRole('link', { name: "Topaz's Bar" })).toBeVisible();
		await expect(page.getByText('The Mole watched')).toBeVisible();
		await expect(page.getByRole('link', { name: 'The Mole' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: /NEW RECAP|EDIT|DELETE/ })).toHaveCount(0);
		expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
	} finally {
		await context.close();
	}
});
