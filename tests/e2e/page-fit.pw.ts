import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { campaignUrl, openAs } from './campaign-access.ts';
import { newEncounter } from '../../src/lib/combat/encounter.ts';

// #214 part 2: no page is wider than a 320px phone with the text enlarged to 150%.
// Each page is measured only once its own heading shows, so a loading or
// sign-in screen can't pass in its place. The campaign name has one long word,
// as the map page uses it as its heading.
const NAME = 'Voyage Undercityextractionnightshift';

async function fits(page: Page, url: string, heading: string) {
	await page.goto(url);
	await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
	await page.evaluate(() => document.fonts.ready);
	await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeAttached();
	// Polled: the page settles once the larger text has laid out.
	await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), { message: `${url} is wider than the screen` }).toBeLessThanOrEqual(0);
}

test.describe('at 320px with 150% text', () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
	});

	test('the pages outside a campaign fit', async ({ page }) => {
		await page.context().route(/supabase\.co/, (route) => route.abort());
		for (const [url, heading] of [
			['/characters', 'CHARACTERS'],
			['/dice', 'DICE'],
			['/rules', 'RULES DATABASE'],
			['/rules/net', 'NET RULES'],
			['/account', 'Log in'], // signed out
			['/campaigns', 'CAMPAIGNS']
		]) await fits(page, url, heading);
	});

	test('NEW CHARACTER fits, and NEXT is on screen and can be pressed', async ({ page }) => {
		await signedIn(page.context()); // making a character needs an account (#140)
		await fits(page, '/characters/new', 'NEW CHARACTER');
		const next = page.getByRole('button', { name: 'NEXT →' });
		await next.scrollIntoViewIfNeeded();
		await expect(next).toBeInViewport({ ratio: 1 });
		// Nothing covers its middle, so a tap there reaches it.
		expect(
			await next.evaluate((el) => {
				const r = el.getBoundingClientRect();
				return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
			})
		).toBe(true);
	});

	test('every campaign page fits for a GM', async ({ page }) => {
		await signedIn(page.context());
		await openAs(page, { name: NAME, role: 'gm' });
		// COMBAT and NET each read one object: no fight started, no architectures yet.
		const answers: Record<string, unknown> = {
			campaign_encounter_view: { id: null, revision: 0, ended: false, encounter: newEncounter(), canManage: true },
			campaign_net_architectures: { canManage: true, architectures: [] },
			net_live_run_view: { run: null }
		};
		await page.context().route(/\/rpc\/(campaign_encounter_view|campaign_net_architectures|net_live_run_view)$/, (route) =>
			route.fulfill({ contentType: 'application/json', body: JSON.stringify(answers[new URL(route.request().url()).pathname.split('/').pop()!]) })
		);
		for (const [place, heading] of [
			['', 'OVERVIEW'],
			['party', 'PARTY'],
			['map', 'Voyage City'], // the built-in map's name
			['battle', 'BATTLE'],
			['dice', 'DICE'],
			['combat', 'COMBAT'],
			['net', 'NET'],
			['lore', 'LORE'],
			['journal', 'JOURNAL'],
			['messages', 'MESSAGES'],
			['stash', 'STASH'],
			['calendar', 'CALENDAR'],
			['timeline', 'TIMELINE'],
			['npcs', 'NPCS']
		]) await fits(page, campaignUrl(place), heading);
	});
});
