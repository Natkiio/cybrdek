import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { campaignUrl } from './campaign-access.ts';
import { expectCampaign } from './nav.ts';

// Campaign addresses (#214): the URL decides which campaign a page shows, the
// layout checks membership before anything renders, and moving to another
// campaign is a full page load, so nothing from the last one can leak across.
const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const CAMPAIGNS = [
	{ id: A, name: 'Arasaka Job', is_public: false, role: 'gm' },
	{ id: B, name: 'Badlands Run', is_public: false, role: 'player' }
];

/** You run A and play in B. `slow` holds back the membership answer for one campaign. */
async function twoCampaigns(context: BrowserContext, slow: { id?: string; ms?: number } = {}) {
	await signedIn(context);
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	const eq = (url: URL, key: string) => url.searchParams.get(key)?.replace(/^eq\./, '');
	await context.route(/\/rest\/v1\/campaign_members\?/, async (route) => {
		const url = new URL(route.request().url());
		const id = eq(url, 'campaign_id');
		if (id && id === slow.id) await new Promise((resolve) => setTimeout(resolve, slow.ms ?? 1500));
		const rows = CAMPAIGNS.filter((c) => !id || c.id === id).map((c) => ({ campaign_id: c.id, role: c.role }));
		return route.fulfill(json(rows));
	});
	await context.route(/\/rest\/v1\/campaigns\?/, (route) => {
		const id = eq(new URL(route.request().url()), 'id');
		return route.fulfill(json(CAMPAIGNS.filter((c) => !id || c.id === id).map(({ role: _, ...c }) => c)));
	});
}

/** Marks this document; a full load clears the mark. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { marked: boolean }).marked = true));
const marked = (page: Page) => page.evaluate(() => (window as unknown as { marked?: boolean }).marked === true);

test('GM in one campaign and player in another: each address shows its own role and tabs', async ({ page, context }) => {
	await twoCampaigns(context);
	await page.goto(campaignUrl('', A));
	await expectCampaign(page, 'Arasaka Job', { gm: true });
	await page.goto(campaignUrl('', B));
	await expectCampaign(page, 'Badlands Run');
	await expect(page.getByRole('heading', { name: 'RUN THE GAME' })).toHaveCount(0);
});

test('switching campaign from the menu is a full page load; Back returns to the first', async ({ page, context }) => {
	await twoCampaigns(context);
	await page.goto(campaignUrl('lore', A));
	await expectCampaign(page, 'Arasaka Job', { gm: true });
	await mark(page);

	// Within a campaign, moving between places keeps the page.
	await page.getByRole('navigation', { name: 'Arasaka Job' }).getByRole('link', { name: 'MAP' }).click();
	await expect(page).toHaveURL(campaignUrl('map', A));
	expect(await marked(page)).toBe(true);

	// To another campaign, the page reloads.
	const menu = page.getByRole('button', { name: 'Menu', exact: true });
	await menu.click();
	await page.locator('#site-menu').getByRole('link', { name: /Badlands Run/ }).click();
	await expect(page).toHaveURL(campaignUrl('', B));
	await expectCampaign(page, 'Badlands Run');
	expect(await marked(page)).toBe(false);

	await page.goBack();
	await expect(page).toHaveURL(campaignUrl('map', A));
	await expectCampaign(page, 'Arasaka Job', { gm: true });
});

test('a slow answer for the last campaign never shows in the next one', async ({ page, context }) => {
	await twoCampaigns(context, { id: A, ms: 2000 });
	await page.goto(campaignUrl('', A));
	await expect(page.getByText('Opening campaign…')).toBeVisible();
	await page.goto(campaignUrl('', B)); // before A's membership answers
	await expectCampaign(page, 'Badlands Run');
	await page.waitForTimeout(2500); // A's answer arrives (or would have)
	await expectCampaign(page, 'Badlands Run');
	await expect(page.locator('main').getByText('Arasaka Job')).toHaveCount(0);
});

test('two tabs keep two campaigns: the address decides, not the last one opened', async ({ context }) => {
	await twoCampaigns(context);
	const first = await context.newPage();
	const second = await context.newPage();
	await first.goto(campaignUrl('lore', A));
	await second.goto(campaignUrl('lore', B));
	await expectCampaign(second, 'Badlands Run');
	await first.reload();
	await expectCampaign(first, 'Arasaka Job', { gm: true });
	await expect(first).toHaveURL(campaignUrl('lore', A));
});

test('old addresses go to the same place in the campaign you opened last', async ({ page, context }) => {
	await twoCampaigns(context);
	await page.goto(campaignUrl('', B));
	await expectCampaign(page, 'Badlands Run');
	for (const [old, place] of [['/lore/tower', 'lore/tower'], ['/vtt', 'battle'], ['/campaigns/stash', 'stash'], ['/net/table', 'net/table']]) {
		await page.goto(old);
		await expect(page).toHaveURL(campaignUrl(place, B));
	}
});

test('with no campaign opened yet, an old address goes to your campaign list', async ({ page, context }) => {
	await twoCampaigns(context);
	await page.goto('/map');
	await expect(page).toHaveURL(/\/campaigns$/);
	await expect(page.getByRole('link', { name: /Arasaka Job/ })).toContainText('GM');
	await expect(page.getByRole('link', { name: /Badlands Run/ })).toContainText('PLAYER');
});
