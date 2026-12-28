import { expect, test, type Route } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { campaignUrl, openAs } from './campaign-access.ts';

const campaignId = '00000000-0000-4000-8000-000000000001';
const message = (id: string, created_at: string) => ({
	id, campaign_id: campaignId, sender: 'gm', recipient: 'runner', from_label: 'UNKNOWN NUMBER',
	body: `Secret ${id}`, image_path: null, created_at, read_at: null as string | null
});

test('unread transmissions queue on a phone and dismiss one at a time', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await signedIn(page.context());
	const rows = [message('later', '2026-12-05T12:01:00Z'), message('first', '2026-12-05T12:00:00Z')];
	await page.context().route(/\/rest\/v1\/campaign_messages(?:\?|$)/, (route: Route) => {
		const request = route.request();
		if (request.method() === 'PATCH') {
			const id = new URL(request.url()).searchParams.get('id')?.replace('eq.', '');
			const row = rows.find((item) => item.id === id);
			if (row) row.read_at = new Date().toISOString();
		}
		return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
	});
	await openAs(page);
	await page.goto(campaignUrl('messages'));
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText('Secret first');
	await expect(dialog).toBeFocused();
	expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(360);
	await dialog.getByRole('button', { name: 'DISMISS' }).click();
	await expect(dialog).toContainText('Secret later');
	await dialog.getByRole('button', { name: 'DISMISS' }).click();
	await expect(dialog).toHaveCount(0);
	expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
	expect(rows.every((row) => row.read_at)).toBe(true);
	await expect(page.getByRole('heading', { name: 'MESSAGES' })).toBeVisible();
});

test('reduced motion reveals the whole transmission immediately', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await signedIn(page.context());
	await page.context().route(/\/rest\/v1\/campaign_messages(?:\?|$)/, (route) => route.fulfill({
		status: 200, contentType: 'application/json', body: JSON.stringify([message('reduced', '2026-12-05T12:00:00Z')])
	}));
	await openAs(page);
	await page.goto(campaignUrl('messages'));
	const dialog = page.getByRole('alertdialog');
	await expect(dialog.locator('.body')).toHaveText('Secret reduced');
	await expect(dialog).toHaveCSS('animation-name', 'none');
});

test('GM picks a campaign player and sends a transmission', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await signedIn(page.context(), 'gm');
	await page.context().route(/\/rpc\/is_campaign_gm/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'true' }));
	await page.context().route(/\/rest\/v1\/campaign_members(?:\?|$)/, (route) => route.fulfill({
		status: 200, contentType: 'application/json', body: JSON.stringify([{ user_id: 'runner', display_name: 'Runner' }])
	}));
	let sent: Record<string, unknown> | null = null;
	await page.context().route(/\/rest\/v1\/campaign_messages(?:\?|$)/, (route) => {
		if (route.request().method() === 'POST') {
			sent = JSON.parse(route.request().postData() ?? '{}');
			return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
				...sent, sender: 'gm', created_at: new Date().toISOString(), read_at: null
			}) });
		}
		return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
	});
	await openAs(page, { role: 'gm' });
	await page.goto(campaignUrl());
	await page.getByLabel('PLAYER', { exact: true }).selectOption('runner');
	await page.getByLabel('FROM', { exact: true }).fill('FIXER ZERO');
	await page.getByLabel('MESSAGE', { exact: true }).fill('Meet me at midnight.');
	await page.getByRole('button', { name: 'SEND', exact: true }).click();
	await expect(page.getByRole('status')).toContainText('MESSAGE SENT');
	expect(sent).toMatchObject({ campaign_id: campaignId, recipient: 'runner', from_label: 'FIXER ZERO', body: 'Meet me at midnight.' });
	await expect(page.getByText('UNREAD', { exact: false }).last()).toBeVisible();
	expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(360);
});
