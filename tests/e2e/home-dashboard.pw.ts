import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { campaignUrl, openAs } from './campaign-access.ts';

// The home dashboard (#101). The dashboard is signed-in
// Home (signed out shows only the splash, #198), so a fake player is signed in
// and the cloud answers empty: the rest works from the device.

async function seed(page: Page, character: Record<string, unknown>) {
	await page.goto('/characters');
	await expect(page.getByRole('heading').first()).toBeVisible();
	await page.evaluate(
		(c) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('cybrdek');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const tx = open.result.transaction('characters', 'readwrite');
					tx.objectStore('characters').put({ ...c, updatedAt: Date.now() });
					tx.oncomplete = () => {
						open.result.close();
						resolve();
					};
				};
			}),
		character
	);
}

const vex = {
	id: 'vex',
	name: 'Vex',
	rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 },
	skills: { handgun: 6 },
	extra: { role: 'solo', roleRank: 4, currentHp: 10, criticalInjuries: [{ location: 'body', roll: 5 }] }
};

test.beforeEach(async ({ context }) => {
	await signedIn(context);
});

test('home shows your character at a glance and links to the sheet', async ({ page }) => {
	await seed(page, vex);
	await page.goto('/');
	const card = page.getByRole('region', { name: 'Your character' });
	await expect(card).toContainText('Vex');
	await expect(card).toContainText('Solo 4');
	await expect(card).toContainText('10 / 45 HP'); // BODY 7, WILL 6
	await expect(card).toContainText('Seriously Wounded');
	await expect(card).toContainText('Broken Ribs');
	await card.getByRole('link', { name: 'SHEET →' }).click();
	await expect(page).toHaveURL(/\/characters\/vex$/);
});

test('with no character, home offers to make one; next-up links go where they say', async ({ page }) => {
	await page.goto('/');
	const card = page.getByRole('region', { name: 'Your character' });
	await expect(card).toContainText('No character on this device yet.');
	await expect(card.getByRole('link', { name: '+ MAKE A CHARACTER' })).toHaveAttribute('href', '/characters/new');
	// No campaign opened yet: only the private Dice; campaign places need one (#214).
	const next = page.getByRole('region', { name: 'NEXT UP' });
	await expect(next.getByRole('link', { name: /^DICE/ })).toHaveAttribute('href', '/dice');
	for (const label of ['COMBAT', 'MAP', 'LORE']) await expect(next.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveCount(0);
	// After opening one, they go to its pages.
	await openAs(page);
	await page.reload();
	for (const [label, place] of [['COMBAT', 'combat'], ['MAP', 'map'], ['LORE', 'lore']]) {
		await expect(next.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('href', campaignUrl(place));
	}
});

test('the roll log shows only the last 5 rolls', async ({ page }) => {
	await page.goto('/dice');
	for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'd6', exact: true }).click();
	const log = page.locator('section.panel').filter({ hasText: 'ROLL LOG' });
	await expect(log.locator('li')).toHaveCount(5);
});


test('dashboard sheet links encode reserved characters in imported IDs', async ({ page }) => {
	const id = 'runner?version=1#copy';
	// (The roster's OPEN links are covered with a synced account in home-roster.pw.ts.)
	await seed(page, { ...vex, id });
	await page.goto('/');
	const sheet = page.getByRole('link', { name: 'SHEET →', exact: true });
	await expect(sheet).toHaveAttribute('href', `/characters/${encodeURIComponent(id)}`);
	await sheet.click();
	await expect(page.getByRole('heading', { name: 'Vex', exact: true })).toBeVisible();
	await expect(page.getByText('NOT FOUND', { exact: true })).toHaveCount(0);
});
