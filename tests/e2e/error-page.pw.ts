import { test, expect } from '@playwright/test';

// The terminal error page (#101): an unknown address keeps the top bar and
// offers a way home instead of a bare error.
test('an unknown address shows NO SUCH ADDRESS with a way home', async ({ page }) => {
	await page.goto('/no-such-place');
	await expect(page.getByRole('heading', { name: 'NO SUCH ADDRESS' })).toBeVisible();
	await expect(page.getByText('/no-such-place')).toBeVisible();
	await page.getByRole('link', { name: '[ HOME ]' }).click();
	await expect(page).toHaveURL('/');
});
