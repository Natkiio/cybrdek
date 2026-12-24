import { expect, type Page } from '@playwright/test';

// The laptop menus that hold links (#214); phones have them all in the ☰ drawer.
const MENUS = ['CHARACTERS', 'CAMPAIGNS', 'RULES', 'Account menu'];

async function openMenuWith(page: Page, label: string) {
	await barReady(page);
	const drawer = page.getByRole('button', { name: 'Menu', exact: true });
	if (await drawer.isVisible()) return drawer.click();
	const link = page.getByRole('link', { name: label, exact: true });
	if (await link.isVisible()) return;
	for (const name of MENUS) {
		const button = page.getByRole('button', { name, exact: true });
		if (!(await button.isVisible())) continue;
		await button.click();
		if (await link.isVisible()) return;
		await page.keyboard.press('Escape');
	}
}

/** Go to a section the way a person would: through the menus (#214). */
export async function goToSection(page: Page, label: string) {
	await openMenuWith(page, label);
	const link = page.getByRole('link', { name: label, exact: true });
	const href = (await link.getAttribute('href')) ?? '/';
	await link.click();
	// Arrived, and the menu has closed behind us.
	await page.waitForURL((url) => (href === '/' ? url.pathname === '/' : `${url.pathname}${url.search}`.startsWith(href)));
	await expect(page.getByRole('button', { name: 'Close menu' })).toHaveCount(0);
}

/** The campaign you have open, as the CAMPAIGNS menu (or the phone drawer) names it, and whether you're its GM. */
/** The bar is drawn by the app after load: wait for it before asking which layout it has. */
async function barReady(page: Page) {
	await expect(page.getByRole('button', { name: 'Menu', exact: true }).or(page.getByRole('button', { name: 'CAMPAIGNS', exact: true }))).toBeVisible();
}

export async function expectCampaign(page: Page, name: string, { gm = false } = {}) {
	await barReady(page);
	const drawer = page.getByRole('button', { name: 'Menu', exact: true });
	const onPhone = await drawer.isVisible();
	await (onPhone ? drawer : page.getByRole('button', { name: 'CAMPAIGNS', exact: true })).click();
	const places = page.locator('.heading').filter({ hasText: name });
	await expect(places).toBeVisible();
	await expect(places.locator('.badge')).toHaveCount(gm ? 1 : 0);
	await expect(page.getByRole('link', { name: 'NPCS', exact: true })).toHaveCount(gm ? 1 : 0);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Close menu' })).toHaveCount(0);
}

/** The CAMPAIGNS menu offers only YOUR CAMPAIGNS: no campaign name and no places until you're a member. */
export async function expectNoCampaign(page: Page, name: string) {
	await barReady(page);
	const drawer = page.getByRole('button', { name: 'Menu', exact: true });
	await ((await drawer.isVisible()) ? drawer : page.getByRole('button', { name: 'CAMPAIGNS', exact: true })).click();
	await expect(page.getByRole('link', { name: 'YOUR CAMPAIGNS', exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'MAP', exact: true })).toHaveCount(0);
	await expect(page.locator('.bar, #site-menu').getByText(name)).toHaveCount(0);
	await page.keyboard.press('Escape');
}
