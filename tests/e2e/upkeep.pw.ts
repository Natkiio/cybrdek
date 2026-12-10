import { test, expect, type Page } from '@playwright/test';
import { openSection } from './sheet.ts';

// Money and monthly costs on the sheet (#79). The character is on this device
// only, and the clock is fixed so "due in 2 days" is always true.
const kay = {
	id: 'kay',
	name: 'Kay',
	rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 },
	skills: {},
	extra: {
		role: 'fixer',
		eb: 1000,
		upkeep: {
			costs: [
				{ id: 'c1', label: 'Rent', monthly: 500 },
				{ id: 'c2', label: 'Food', monthly: 300 }
			],
			paidUntil: '2045-03-10',
			log: []
		}
	}
};

async function seed(page: Page) {
	await page.clock.setFixedTime(new Date('2045-03-08T12:00:00'));
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.goto('/characters');
	await expect(page.getByRole('heading', { name: 'CHARACTERS' })).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(
				(c) =>
					new Promise<boolean>((resolve) => {
						const db = indexedDB.open('cybrdek');
						db.onerror = () => resolve(false);
						db.onsuccess = () => {
							if (!db.result.objectStoreNames.contains('characters')) {
								db.result.close();
								return resolve(false);
							}
							const tx = db.result.transaction('characters', 'readwrite');
							tx.objectStore('characters').put({ ...c, updatedAt: Date.now() });
							tx.oncomplete = () => {
								db.result.close();
								resolve(true);
							};
							tx.onerror = () => resolve(false);
						};
					}),
				kay
			)
		)
		.toBe(true);
}

const panel = (page: Page) =>
	page.locator('section.panel').filter({ has: page.getByText('MONEY & RENT', { exact: true }) });

async function openSheet(page: Page) {
	await page.goto('/characters/kay');
	await expect(page.getByRole('heading', { name: 'Kay', level: 1 })).toBeVisible();
	await openSection(page, 'MONEY & RENT');
	await expect(panel(page)).toBeVisible();
}

test('the roster and the sheet warn when rent is nearly due; paying moves the date on', async ({ page }) => {
	await seed(page);
	await page.reload();
	await expect(page.locator('.character-row').filter({ hasText: 'Kay' }).getByText('RENT DUE')).toBeVisible();

	await openSheet(page);
	const money = panel(page);
	await expect(money.getByRole('status')).toHaveText(/RENT DUE IN 2 DAYS · 800 EB/);
	await expect(money.getByTestId('eb')).toHaveText('1000');

	await money.getByRole('button', { name: 'PAY A MONTH · 800' }).click();
	await expect(money.getByTestId('eb')).toHaveText('200');
	await expect(money.getByRole('status')).toHaveCount(0);
	await expect(money.getByLabel('Paid until')).toHaveValue('2045-04-10');
	await expect(money.getByText('Month to 2045-04-10')).toBeVisible();

	// Not enough cash for another month.
	await expect(money.getByRole('button', { name: 'PAY A MONTH · 800' })).toBeDisabled();
	await expect(money.getByText('Needs 800 eb. You have 200.')).toBeVisible();

	// It's saved.
	await page.reload();
	await openSection(page, 'MONEY & RENT');
	await expect(panel(page).getByTestId('eb')).toHaveText('200');
	await page.goto('/characters');
	await expect(page.locator('.character-row').filter({ hasText: 'Kay' })).toBeVisible();
	await expect(page.getByText('RENT DUE')).toHaveCount(0);
});

test('cash goes up and down with a note, and costs can be added and removed', async ({ page }) => {
	await seed(page);
	await openSheet(page);
	const money = panel(page);

	await money.getByLabel('Amount of eb').fill('250');
	await money.getByLabel('Note').fill('Job pay');
	await money.getByRole('button', { name: 'GAIN' }).click();
	await expect(money.getByTestId('eb')).toHaveText('1250');
	await expect(money.locator('.log li').first()).toContainText('Job pay');

	await money.getByLabel('Amount of eb').fill('5000');
	await money.getByRole('button', { name: 'SPEND' }).click();
	await expect(money.getByText('Only 1250 eb on hand.')).toBeVisible();
	await expect(money.getByTestId('eb')).toHaveText('1250');

	await money.getByLabel('Monthly cost name').fill('Cyberware upkeep');
	await money.getByLabel('eb per month').fill('100');
	await money.getByRole('button', { name: 'ADD' }).click();
	await expect(money.getByText('900 eb / month')).toBeVisible();

	await money.getByRole('button', { name: 'Remove Food' }).click();
	await expect(money.getByText('600 eb / month')).toBeVisible();
	await expect(money.getByRole('button', { name: 'PAY A MONTH · 600' })).toBeEnabled();
});

test('on a 360px phone the panel fits without sideways scroll', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await seed(page);
	await openSheet(page);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
	for (const button of await panel(page).getByRole('button').all()) {
		const box = await button.boundingBox();
		expect(box!.height).toBeGreaterThanOrEqual(44);
	}
});

const GAME = 'c0000000-0000-4000-8000-000000000082';

/**
 * Sign in as u1 with Kay in a campaign whose game date the test controls.
 * `hold` delays the campaign lookup until the test lets it go.
 */
async function inCampaign(page: Page) {
	const world = { gameDate: '2045-03-08', hold: null as Promise<void> | null, campaign: GAME, calendarDown: false };
	await seed(page);
	await page.clock.setFixedTime(new Date('2026-12-09T12:00:00')); // real time is far from the game's 2045
	await page.context().unroute(/supabase\.co/);
	await page.context().route(/supabase\.co/, async (route) => {
		const url = new URL(route.request().url());
		const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
		if (url.pathname.endsWith('/characters') && url.searchParams.get('select') === 'campaign_id') {
			if (world.hold) await world.hold;
			return json({ campaign_id: world.campaign });
		}
		if (url.pathname.endsWith('/campaign_calendar')) {
			if (world.calendarDown) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"down"}' });
			return json(world.campaign === GAME ? [{ campaign_id: GAME, start_date: '2045-03-01', game_date: world.gameDate }] : []);
		}
		return json(url.pathname.includes('/auth/') ? {} : []);
	});
	await page.evaluate(() => localStorage.setItem('sb-hntlvhspyllaaidvxlox-auth-token', JSON.stringify({
		access_token: 'test-token', refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600,
		expires_at: Math.floor(Date.now() / 1000) + 3600,
		user: { id: 'u1', aud: 'authenticated', email: 'someone@example.com', app_metadata: {}, user_metadata: {}, created_at: '' }
	})));
	return world;
}

test('a character in a campaign pays rent on the game date, not the real one', async ({ page }) => {
	await inCampaign(page);
	await openSheet(page);
	const money = panel(page);
	// Paid until 2045-03-10 on game Day 8 (2045-03-08): due in 2 days, not 18 years away.
	await expect(money.getByText('Rent runs on game time: Day 8, 2045-03-08.')).toBeVisible();
	await expect(money.getByRole('status')).toHaveText(/RENT DUE IN 2 DAYS · 800 EB/);
	await money.getByRole('button', { name: 'PAY A MONTH · 800' }).click();
	await expect(money.getByLabel('Paid until')).toHaveValue('2045-04-10');

	// Offline, the sheet keeps the last game date it saw instead of flipping to real time.
	await page.context().unroute(/supabase\.co/);
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.reload();
	await openSection(page, 'MONEY & RENT');
	await expect(panel(page).getByText('Rent runs on game time: Day 8, 2045-03-08.')).toBeVisible();
});

test('money that is logged by date waits until the sheet knows which clock rent runs on', async ({ page }) => {
	const world = await inCampaign(page);
	let release = () => {};
	world.hold = new Promise((resolve) => (release = resolve));
	await openSheet(page);
	const money = panel(page);
	await expect(money.getByText("Checking the campaign's game date…")).toBeVisible();
	await expect(money.getByRole('button', { name: 'PAY A MONTH · 800' })).toBeDisabled();
	await money.getByLabel('Amount of eb').fill('100');
	await expect(money.getByRole('button', { name: 'GAIN' })).toBeDisabled();
	release();
	world.hold = null;
	await expect(money.getByText('Rent runs on game time: Day 8, 2045-03-08.')).toBeVisible();
	await money.getByRole('button', { name: 'GAIN' }).click();
	await expect(money.locator('.log li').first()).toContainText('2045-03-08');
});

test('a payment uses the game date as it is now, even if the GM moved it while the sheet was open', async ({ page }) => {
	const world = await inCampaign(page);
	await openSheet(page);
	const money = panel(page);
	await expect(money.getByText('Rent runs on game time: Day 8, 2045-03-08.')).toBeVisible();
	world.gameDate = '2045-03-20'; // the GM advances the calendar
	await money.getByRole('button', { name: 'PAY A MONTH · 800' }).click();
	await expect(money.locator('.log li').first()).toContainText('2045-03-20');
	await expect(money.getByText('Rent runs on game time: Day 20, 2045-03-20.')).toBeVisible();
});

test('a payment is refused, not made on the old clock, when the character moved campaign and the new date is unknown', async ({ page }) => {
	const world = await inCampaign(page);
	await openSheet(page);
	const money = panel(page);
	await expect(money.getByText('Rent runs on game time: Day 8, 2045-03-08.')).toBeVisible();
	// The character is moved to another campaign, whose calendar can't be read right now.
	world.campaign = 'c0000000-0000-4000-8000-0000000000b2';
	world.calendarDown = true;
	await money.getByRole('button', { name: 'PAY A MONTH · 800' }).click();
	await expect(money.getByText("Can't reach the campaign's game date yet. Try again when you're online.")).toBeVisible({ timeout: 15_000 });
	await expect(money.getByTestId('eb')).toHaveText('1000');
	await expect(money.getByLabel('Paid until')).toHaveValue('2045-03-10');
});

