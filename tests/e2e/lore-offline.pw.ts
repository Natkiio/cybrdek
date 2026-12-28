import { signedIn } from './signed-in.ts';
import { openAs, campaignUrl } from './campaign-access.ts';
import { test, expect } from '@playwright/test';

// Lore pages offline (#38 follow-up). Supabase is blocked for the whole test,
// so nothing here depends on (or touches) the live database.
const entry = (title: string, slug: string, visible: boolean, body = '') => ({
	id: slug,
	slug,
	title,
	type: 'location',
	summary: `${title} summary`,
	body,
	visible,
	created_at: '',
	updated_at: ''
});

test('lore list and entry pages open offline from the on-device copy', async ({ page, context }) => {
	await signedIn(context);
	await openAs(page);
	await page.goto(campaignUrl('lore'));
	await expect(page.getByRole('navigation', { name: 'Voyage City' })).toBeVisible();
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
		if (!navigator.serviceWorker.controller)
			await new Promise<void>((resolve) =>
				navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
			);
	});

	// What a player's device would have saved last time it was online. A hidden
	// entry is planted too: the app must never show one from the cache.
	await page.evaluate(
		(entries) => localStorage.setItem('cybrdek.lore.v1', JSON.stringify(entries)),
		[
			entry('Araki', 'araki', true, 'Home turf of [[Gecko]] and [[Bowetown|the slums]].'),
			entry('Bowetown', 'bowetown', true),
			entry('Secret Plan', 'secret-plan', false)
		]
	);

	await context.route(/supabase\.co/, route => route.abort());
	await page.route(/supabase\.co/, route => route.abort());
	await context.setOffline(true);

	// An entry page this browser has never opened: served from the lore shell.
	await page.goto(campaignUrl('lore/araki'));
	await expect(page.getByRole('heading', { name: 'Araki' })).toBeVisible({ timeout: 15000 });
	await expect(page.getByText('OFFLINE: showing the copy saved on this device.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'the slums' })).toHaveAttribute('href', campaignUrl('lore/bowetown'));
	await expect(page.getByRole('link', { name: 'Gecko' })).toHaveCount(0); // not known → plain text

	await page.goto(campaignUrl('lore'));
	await expect(page.getByRole('link', { name: /Bowetown/ })).toBeVisible({ timeout: 15000 });
	await expect(page.getByText('Secret Plan')).toHaveCount(0);

	await page.goto('/account');
	await expect(page.getByRole('heading', { name: /^Log in$|^ACCOUNT$/ })).toBeVisible();
});
