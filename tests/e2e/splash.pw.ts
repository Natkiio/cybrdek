import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';

// The signed-out splash (#192, #196): a live ASCII moon bleeding digits over a night city.

const SPLASH = { name: /Characters, and Campaigns in one Place/ };

/** A cheap fingerprint of what the canvas shows right now. */
async function fingerprint(page: Page): Promise<{ lit: number; sum: number }> {
	return page.locator('.splash canvas').evaluate((c: HTMLCanvasElement) => {
		const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
		let lit = 0, sum = 0;
		for (let i = 0; i < d.length; i += 4 * 37) {
			if (d[i] > 60) lit++;
			sum += d[i] + d[i + 1];
		}
		return { lit, sum };
	});
}

test('signed out, Home opens on the splash and the picture keeps moving', async ({ page, context }) => {
	await context.route(/supabase\.co/, (route) => route.abort());
	await page.goto('/');
	const splash = page.getByRole('region', SPLASH);
	await expect(splash).toBeVisible();
	await expect(splash.getByRole('img', { name: /bleeding/ })).toBeVisible();
	await expect(splash.getByRole('link', { name: 'CREATE ACCOUNT' })).toHaveAttribute('href', '/account?new');
	await expect(splash.getByRole('link', { name: 'LOG IN' })).toHaveAttribute('href', '/account');

	// Drawn: plenty of lit cells once the intro has decoded.
	await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 8000 }).toBeGreaterThan(50);
	const a = await fingerprint(page);
	await page.waitForTimeout(400);
	const b = await fingerprint(page);
	expect(b.sum).not.toBe(a.sum);

	// It is the whole page: no scrolling either way, no device dashboard below it,
	// and the Homebrew Content Policy notice rides along inside it.
	const overflow = await page.evaluate(() => ({
		x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
		y: document.documentElement.scrollHeight - document.documentElement.clientHeight
	}));
	expect(overflow.x).toBeLessThanOrEqual(0);
	expect(overflow.y).toBeLessThanOrEqual(1);
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toHaveCount(0);
	await expect(splash.getByRole('link', { name: 'Homebrew Content Policy' })).toBeVisible();
	await expect(page.locator('footer')).toBeHidden();
});

test('every load starts the moon from the top: no boot screen, the intro decodes again', async ({ page, context }) => {
	await context.route(/supabase\.co/, (route) => route.abort());
	for (let load = 0; load < 2; load++) {
		if (load) await page.reload();
		else await page.goto('/');
		await expect(page.getByRole('button', { name: /TAP TO SKIP/ })).toHaveCount(0);
		// Early in the intro only the top rows have decoded; once it settles, far more is lit.
		await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 4000 }).toBeGreaterThan(0);
		const early = (await fingerprint(page)).lit;
		await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 8000 }).toBeGreaterThan(early * 1.5);
	}
});

test('with reduced motion it draws one still frame', async ({ browser }) => {
	const context = await browser.newContext({ reducedMotion: 'reduce' });
	await context.route(/supabase\.co/, (route) => route.abort());
	const page = await context.newPage();
	await page.goto('/');
	await expect(page.getByRole('region', SPLASH)).toBeVisible();
	await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 8000 }).toBeGreaterThan(50);
	const a = await fingerprint(page);
	await page.waitForTimeout(500);
	expect(await fingerprint(page)).toEqual(a);
	await context.close();
});

test('on a phone the panel and both links still fit', async ({ browser }) => {
	const context = await browser.newContext({ viewport: { width: 390, height: 760 } });
	await context.route(/supabase\.co/, (route) => route.abort());
	const page = await context.newPage();
	await page.goto('/');
	const splash = page.getByRole('region', SPLASH);
	await expect(splash.getByRole('link', { name: 'LOG IN' })).toBeInViewport();
	await expect(splash.getByRole('link', { name: 'CREATE ACCOUNT' })).toBeInViewport();
	await expect(splash.getByRole('link', { name: 'Homebrew Content Policy' })).toBeInViewport();
	const scroll = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
	expect(scroll).toBeLessThanOrEqual(1);
	await context.close();
});

test('signed in, there is no splash', async ({ page, context }) => {
	await signedIn(context);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Home' })).toBeAttached();
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toBeVisible();
	await expect(page.getByRole('region', SPLASH)).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Homebrew Content Policy' })).toBeVisible(); // back in the footer
});

test('phone reload never flashes the dashboard or the footer before the splash', async ({ page, context }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await context.route(/supabase\.co/, (route) => route.abort());
	// Watch the DOM from the very first byte: any dashboard element counts, even for one frame.
	await page.addInitScript(() => {
		const w = window as unknown as { __flash: string[] };
		w.__flash = [];
		const look = () => {
			const at = `@${Math.round(performance.now())}ms`;
			if (document.querySelector('.dashboard')) w.__flash.push(`dashboard ${at}`);
			// The page footer (its own copy of the notice) must not show either:
			// signed out, the splash carries the notice (#204). Before the
			// stylesheets load the browser paints nothing, so only check after.
			const footer = document.querySelector('.shell > footer');
			if (footer && document.styleSheets.length && getComputedStyle(footer).display !== 'none') w.__flash.push(`footer ${at}`);
		};
		new MutationObserver(look).observe(document, { childList: true, subtree: true });
		document.addEventListener('DOMContentLoaded', look);
	});
	for (let load = 0; load < 3; load++) {
		if (load) await page.reload();
		else await page.goto('/');
		await expect(page.getByRole('region', SPLASH)).toBeVisible();
		expect(await page.evaluate(() => (window as unknown as { __flash: string[] }).__flash)).toEqual([]);
	}
});
