import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';

// The signed-out splash (#192, #194): a live ASCII eye crying digits over a night city.

const SPLASH = { name: /campaigns in one place/ };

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
	const eye = page.waitForResponse(/eye[^/]*\.webp$/);
	await page.goto('/');
	expect((await eye).ok()).toBe(true); // the eye picture is served
	const splash = page.getByRole('region', SPLASH);
	await expect(splash).toBeVisible();
	await expect(splash.getByRole('img', { name: /anime eye/ })).toBeVisible();
	await expect(splash.getByRole('link', { name: 'CREATE ACCOUNT' })).toHaveAttribute('href', '/account?new');
	await expect(splash.getByRole('link', { name: 'LOG IN' })).toHaveAttribute('href', '/account');

	// Drawn: plenty of lit cells once the intro has decoded.
	await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 8000 }).toBeGreaterThan(50);
	const a = await fingerprint(page);
	await page.waitForTimeout(400);
	const b = await fingerprint(page);
	expect(b.sum).not.toBe(a.sum);

	// It fills the width without a sideways scroll.
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
});

test('with reduced motion it draws one still frame', async ({ browser }) => {
	const context = await browser.newContext({ reducedMotion: 'reduce' });
	await context.route(/supabase\.co/, (route) => route.abort());
	const page = await context.newPage();
	await page.goto('/');
	await expect(page.getByRole('region', SPLASH)).toBeVisible();
	await expect.poll(async () => (await fingerprint(page)).lit, { timeout: 8000 }).toBeGreaterThan(50);
	// The still frame is redrawn once the eye picture loads; after that nothing moves.
	await page.waitForLoadState('networkidle');
	await page.waitForTimeout(300);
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
	await context.close();
});

test('signed in, there is no splash', async ({ page, context }) => {
	await signedIn(context);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Home' })).toBeAttached();
	await expect(page.getByRole('heading', { name: 'NEXT UP' })).toBeVisible();
	await expect(page.getByRole('region', SPLASH)).toHaveCount(0);
});
