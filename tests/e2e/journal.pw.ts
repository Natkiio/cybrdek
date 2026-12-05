import { expect, test } from '@playwright/test';
import { signedIn } from './signed-in.ts';

test('a player creates, edits, shares and deletes a journal entry on a phone', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await signedIn(page.context());
	const rows: Record<string, unknown>[] = [];
	let writes = 0;
	await page.context().route(/\/rest\/v1\/journal_entries(?:\?|$)/, (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
		if (request.method() === 'GET') return json(rows.filter((row) => row.owner === 'runner'));
		if (request.method() === 'POST') {
			const input = JSON.parse(request.postData() ?? '{}');
			const row = { id: 'entry-1', owner: 'runner', title: input.title, body: input.body,
				campaign_id: input.campaign_id, shared_with_gm: false,
				created_at: '2026-12-05T12:00:00Z', updated_at: '2026-12-05T12:00:00Z' };
			rows.push(row);
			return json(row);
		}
		const id = url.searchParams.get('id')?.replace('eq.', '');
		const row = rows.find((item) => item.id === id);
		if (request.method() === 'PATCH' && row) {
			Object.assign(row, JSON.parse(request.postData() ?? '{}'));
			writes++;
			return json(row);
		}
		if (request.method() === 'DELETE') {
			rows.splice(rows.findIndex((item) => item.id === id), 1);
			return json([]);
		}
		return json([]);
	});

	await page.goto('/journal');
	await expect(page.getByRole('heading', { name: 'JOURNAL' })).toBeVisible();
	await page.getByRole('button', { name: 'NEW ENTRY' }).click();
	await expect(page.getByLabel('TITLE')).toHaveValue('Untitled entry');
	await page.getByLabel('TITLE').fill('Session notes');
	await page.getByLabel('BODY').fill('A secret clue.');
	await expect(page.getByRole('status')).toHaveText('SAVED');
	await page.getByLabel('SHARE WITH GM').check();
	await expect(page.getByRole('status')).toHaveText('SAVED');
	expect(rows[0]?.title).toBe('Session notes');
	expect(rows[0]?.body).toBe('A secret clue.');
	await expect.poll(() => rows[0]?.shared_with_gm).toBe(true);
	await expect.poll(() => writes).toBeGreaterThan(0);
	expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(360);
	await page.getByRole('button', { name: 'DELETE ENTRY' }).click();
	await page.getByRole('button', { name: 'CONFIRM DELETE' }).click();
	await expect(page.getByText('No entries here yet.')).toBeVisible();
	expect(rows).toHaveLength(0);
});

test('signed-out visitors get a sign-in link', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
	await page.goto('/journal');
	const link = page.getByRole('link', { name: 'SIGN IN', exact: true }).last();
	await expect(link).toHaveAttribute('href', '/account');
	await expect(link).toHaveCSS('min-height', '44px');
});
