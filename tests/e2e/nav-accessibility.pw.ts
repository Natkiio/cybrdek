import { test, expect } from '@playwright/test';
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context }) => { await context.route(/supabase\.co/, route => route.abort()); });

test('phone drawer: modal, Escape closes it and focus returns to the menu button', async ({ page }) => {
	await page.goto('/characters');
	const toggle = page.getByRole('button', { name: 'Menu', exact: true });
	await toggle.focus();
	await page.keyboard.press('Enter');
	const drawer = page.getByRole('dialog', { name: 'Menu' });
	await expect(drawer).toBeVisible();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	// However far you Tab, focus never reaches the page behind the drawer (past
	// the last link it may visit the browser's own controls, then comes back).
	const inside = new Set<string>();
	for (let i = 0; i < 30; i++) {
		await page.keyboard.press('Tab');
		const where = await page.evaluate(() => {
			const el = document.activeElement;
			return !el || el === document.body ? 'browser' : el.closest('#site-menu') ? el.textContent!.trim() : `behind: ${el.outerHTML.slice(0, 80)}`;
		});
		expect(where).not.toMatch(/^behind/);
		inside.add(where);
	}
	expect(inside.has('DICE')).toBe(true);
	await page.keyboard.press('Escape');
	await expect(drawer).toBeHidden();
	await expect(toggle).toBeFocused();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Enter');
	await expect(drawer).toBeVisible();
	await page.getByRole('button', { name: 'Close menu' }).click();
	await expect(drawer).toBeHidden();
	await expect(toggle).toBeFocused();
});

test('phone drawer: every section, the current page marked, closes on navigation', async ({ page }) => {
	await page.goto('/rules/net');
	await page.getByRole('button', { name: 'Menu', exact: true }).click();
	const drawer = page.getByRole('dialog', { name: 'Menu' });
	await expect(drawer.locator('[aria-current="page"]')).toHaveText('NET RULES');
	for (const label of ['ALL CHARACTERS', 'NEW CHARACTER', 'YOUR CAMPAIGNS', 'RULES', 'NET RULES', 'DICE', 'SIGN IN', 'CREATE ACCOUNT'])
		await expect(drawer.getByRole('link', { name: label, exact: true })).toBeVisible();
	// Signed out you're no campaign's member: no campaign name, no places (#214).
	for (const label of ['MAP', 'COMBAT', 'NPCS']) await expect(drawer.getByRole('link', { name: label, exact: true })).toHaveCount(0);
	await expect(drawer.getByText('Voyage City')).toHaveCount(0);
	await drawer.getByRole('link', { name: 'DICE', exact: true }).click();
	await expect(page).toHaveURL(/\/dice$/);
	await expect(drawer).toBeHidden();
});

test('laptop menus: disclosure buttons, Escape returns focus, a click or Tab away closes them', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/dice');
	await expect(page.getByRole('link', { name: 'DICE', exact: true })).toHaveAttribute('aria-current', 'page');
	const rules = page.getByRole('button', { name: 'RULES', exact: true });
	await rules.focus();
	await page.keyboard.press('Enter');
	await expect(rules).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'RULES', exact: true })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('link', { name: 'NET RULES' })).toHaveCount(0);
	await expect(rules).toBeFocused();
	// Tabbing past the last link closes it.
	await page.keyboard.press('Enter');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(rules).toHaveAttribute('aria-expanded', 'false');
	// A click elsewhere closes it, and a field you were typing in keeps focus.
	await rules.click();
	const input = page.getByLabel('Dice expression');
	await input.click();
	await expect(rules).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Escape');
	await expect(input).toBeFocused();
	// Only one menu at a time.
	await page.getByRole('button', { name: 'CHARACTERS', exact: true }).click();
	await page.getByRole('button', { name: 'CAMPAIGNS', exact: true }).click();
	await expect(page.getByRole('link', { name: 'ALL CHARACTERS' })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'YOUR CAMPAIGNS' })).toBeVisible();
});

test('signed out, a campaign saved on a shared device stays private', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.addInitScript(() => localStorage.setItem('cybrdek:campaign', JSON.stringify({ id: 'c0000000-0000-4000-8000-000000000009', name: 'Secret Heist' })));
	await page.goto('/dice');
	await page.getByRole('button', { name: 'CAMPAIGNS', exact: true }).click();
	await expect(page.getByRole('link', { name: 'YOUR CAMPAIGNS', exact: true })).toBeVisible();
	await expect(page.getByText('Secret Heist')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'MAP', exact: true })).toHaveCount(0);
});

test('growing the window to laptop width closes the drawer and keeps focus visible', async ({ page }) => {
	await page.goto('/dice');
	await page.getByRole('button', { name: 'Menu', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
	await expect(page.getByRole('link', { name: 'CYBRDEK://' }).first()).toBeFocused();
	await expect(page.getByRole('button', { name: 'CHARACTERS', exact: true })).toBeVisible();
});

const LONG = 'CampaignWithAnEightyCharacterNameABCDEFGHIJKLMNOPQRSTUVWXYZ012345678901234567890123';
for (const [width, text] of [[320, 150], [390, 100], [390, 150], [1280, 100], [1280, 150]] as const) {
	test(`the bar fits at ${width}px with ${text}% text and a long campaign name`, async ({ page }) => {
		await page.setViewportSize({ width, height: 844 });
		await page.addInitScript((name) => localStorage.setItem('cybrdek:campaign', JSON.stringify({ id: 'c0000000-0000-4000-8000-000000000002', name })), LONG);
		await page.goto('/characters/new');
		if (text !== 100) await page.addStyleTag({ content: `html { font-size: ${text}% !important; }` });
		await page.evaluate(() => document.fonts.ready);
		// The bar and its menus only: some page headings are still too wide at 320px
		// with 150% text, which the page tidy-ups will fix.
		const fits = () => page.evaluate(() => [...document.querySelectorAll('.bar *')].every((el) => el.getBoundingClientRect().right <= innerWidth + 0.5));
		expect(await fits()).toBe(true);
		if (width < 900) {
			await page.getByRole('button', { name: 'Menu', exact: true }).click();
			await expect(page.locator('#site-menu [aria-current="page"]')).toHaveText('NEW CHARACTER');
			expect(await page.evaluate(() => [...document.querySelectorAll('#site-menu *')].every((el) => el.getBoundingClientRect().right <= innerWidth + 0.5))).toBe(true);
		} else {
			await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeHidden();
			const ys = await page.locator('.inline > *').evaluateAll((items) => items.map((el) => Math.round(el.getBoundingClientRect().bottom)));
			expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(2);
			await page.getByRole('button', { name: 'CAMPAIGNS', exact: true }).click();
			expect(await fits()).toBe(true);
		}
	});
}

test('roll modifiers retain readable text contrast after the flash settles', async ({ page }) => {
	await page.goto('/dice');
	await page.getByLabel('Dice expression').fill('1d10+12');
	await page.getByRole('button', { name: 'ROLL', exact: true }).click();
	await page.locator('.rolls li').first().evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
	const colors = await page.locator('.rolls .modifier').first().evaluate(el => ({
		text: getComputedStyle(el).color, background: getComputedStyle(el.closest('li')!).backgroundColor
	}));
	const luminance = (rgb: string) => rgb.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => c / 255)
		.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
		.reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
	const light = luminance(colors.text), dark = luminance(colors.background);
	expect((Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)).toBeGreaterThanOrEqual(4.5);
});
