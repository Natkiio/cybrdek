import { expect, test } from '@playwright/test';
import { findPlace } from './map-helpers.ts';
import { signedIn } from './signed-in.ts';
import { campaignUrl, openAs } from './campaign-access.ts';

for (const width of [390, 1280]) {
  test(`GM focuses an existing district and returns to the full map at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signedIn(page.context(), 'gm');
    await openAs(page, { role: 'gm' });
    await page.route(/supabase\.co\/rest\/v1\/rpc\/is_campaign_gm/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: 'true' }));
    await page.goto(campaignUrl('map'));
    await findPlace(page, 'West Ridge');
    await page.getByRole('button', { name: 'FOCUS DISTRICT' }).click();
    const focused = page.getByLabel('Focused map area');
    await expect(focused).toContainText('FOCUSED DISTRICT: West Ridge');
    await expect(page.locator('polygon.selected')).not.toHaveCount(0);
    await focused.getByRole('button', { name: 'BACK TO FULL MAP' }).click();
    await expect(focused).toHaveCount(0);
    await expect(page.getByLabel('Map zoom')).toHaveText('100%');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('a player sees districts but no focus controls', async ({ page }) => {
  await signedIn(page.context());
  await openAs(page);
  await page.goto(campaignUrl('map'));
  await findPlace(page, 'West Ridge');
  await expect(page.getByRole('button', { name: 'FOCUS DISTRICT' })).toHaveCount(0);
  await expect(page.getByLabel('Focused map area')).toHaveCount(0);
});

test('a GM can open a place pin while focused on its district', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedIn(page.context(), 'gm');
  await openAs(page, { role: 'gm' });
  await page.route(/supabase\.co\/rest\/v1\/rpc\/is_campaign_gm/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'true' }));
  await page.route(/supabase\.co\/rest\/v1\/map_pins/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
      { id: 'ridge-cache', x: 1050, y: 390, label: 'Ridge Cache', lore_entry_id: null, visible: true, category: 'other' }
    ]) }));
  await page.goto(campaignUrl('map'));
  await findPlace(page, 'West Ridge');
  await page.getByRole('button', { name: 'FOCUS DISTRICT' }).click();
  await expect(page.getByLabel('Focused map area')).toContainText('West Ridge');
  await page.locator('g.pin').click();
  await expect(page.getByLabel('Selected place')).toContainText('Ridge Cache');
  await expect(page.getByLabel('Focused map area')).toBeVisible();
});
