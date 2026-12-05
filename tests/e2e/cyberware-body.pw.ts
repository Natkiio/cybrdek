import { test, expect } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { openFold } from './sheet.ts';

test('starter cyberware highlights its region beside the selection on a phone', async ({ page, context }) => {
	await signedIn(context);
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/characters/new');
	await page.getByPlaceholder('e.g. Johnny Silverhand').fill('Body Runner');
	await page.getByRole('button', { name: 'NEXT →' }).click();
	await page.getByRole('button', { name: /Netrunner/ }).click();
	await expect(page.getByLabel(/Start with the Netrunner kit/)).toBeChecked();
	await page.getByRole('button', { name: 'NEXT →' }).click();
	await page.getByRole('button', { name: 'Raise REF' }).click();
	await page.getByRole('button', { name: 'Raise INT' }).click();
	await page.getByRole('button', { name: 'NEXT →' }).click();
	await page.getByRole('button', { name: 'NEXT →' }).click();
	await page.getByRole('button', { name: 'CREATE CHARACTER' }).click();
	await expect(page.getByRole('heading', { name: 'Body Runner', exact: true })).toBeVisible();
	await openFold(page, 'CYBERWARE & HUMANITY');

	const panel = page.locator('section.panel').filter({ has: page.getByText('CYBERWARE & HUMANITY', { exact: true }) });
	const names = panel.getByRole('list', { name: 'Installed cyberware' }).locator('button.name');
	const highlighted = panel.locator('svg .part.active');
	// The body artwork is a real file that's served (and so precached for offline use).
	const art = await panel.locator('svg image').getAttribute('href');
	expect((await page.request.get(art!)).status()).toBe(200);
	await panel.getByRole('button', { name: 'Shift Tacts', exact: true }).click();
	await expect(highlighted).toHaveCount(1);
	await expect(panel.locator('svg .part.active[data-region="eyes"]')).toHaveCount(1);
	await expect(panel.getByText('Affected region: Eyes')).toBeVisible();

	const diagram = await panel.locator('svg').boundingBox();
	const info = await panel.locator('.body-info').boundingBox();
	expect(diagram).not.toBeNull();
	expect(info).not.toBeNull();
	expect(diagram!.width).toBeGreaterThanOrEqual(90);
	expect(diagram!.width).toBeLessThanOrEqual(110);
	expect(diagram!.x + diagram!.width).toBeLessThanOrEqual(info!.x);

	await panel.getByRole('button', { name: 'Neural Link', exact: true }).click();
	await expect(highlighted).toHaveCount(0);
	await expect(panel.getByText('Affected region: Nervous system; no specific site recorded')).toBeVisible();
	for (const name of await names.all()) {
		const box = await name.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
