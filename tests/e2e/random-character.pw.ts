import { test, expect } from '@playwright/test';

// #139: the STATS step can spend all 62 points at random, and the steppers still work after.
test('allocating STATs randomly spends every point and can be tweaked', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.goto('/characters/new');
	await page.getByPlaceholder('e.g. Johnny Silverhand').fill('Dice Kid');
	await page.getByRole('button', { name: 'NEXT →' }).click();
	await page.getByRole('button', { name: /Solo/ }).click();
	await page.getByRole('button', { name: 'NEXT →' }).click();

	const pool = page.locator('.pool');
	await expect(pool.locator('strong')).toHaveText('2');
	await page.getByRole('button', { name: 'ALLOCATE RANDOMLY' }).click();
	await expect(pool.locator('strong')).toHaveText('0');
	await page.getByRole('button', { name: 'ALLOCATE RANDOMLY' }).click();
	await expect(pool.locator('strong')).toHaveText('0');
	await expect(page.getByRole('button', { name: 'NEXT →' })).toBeEnabled();

	// Lower one STAT that has room, and the point comes back.
	const lower = page.getByRole('button', { name: /^Lower / }).and(page.locator(':enabled')).first();
	await lower.click();
	await expect(pool.locator('strong')).toHaveText('1');
});

// #138: one tap fills every step and lands on REVIEW; nothing saves until CREATE CHARACTER.
test('a random character lands on REVIEW, rerolls, and saves', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.goto('/characters/new');
	await page.getByRole('button', { name: 'RANDOM CHARACTER' }).click();

	await expect(page.getByText('05 // REVIEW')).toBeVisible();
	await expect(page.locator('.problems')).toHaveCount(0);
	const handle = page.locator('.review div', { hasText: 'HANDLE' }).locator('dd');
	await expect(handle).toHaveText(/^\S+ \S+$/);

	// Rerolling keeps us on a valid REVIEW (a new roll can repeat a name, so only check validity).
	for (let i = 0; i < 5; i++) {
		await page.getByRole('button', { name: 'REROLL' }).click();
		await expect(page.locator('.problems')).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'CREATE CHARACTER' })).toBeEnabled();
	}

	const name = (await handle.textContent())!.trim();
	await page.getByRole('button', { name: 'CREATE CHARACTER' }).click();
	await expect(page.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
});
