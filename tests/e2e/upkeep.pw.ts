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
