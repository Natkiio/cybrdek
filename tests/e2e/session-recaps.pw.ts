import { openAs, campaignUrl } from './campaign-access.ts';
import { expect, test } from '@playwright/test';
import { signedIn } from './signed-in.ts';

test('a published recap renders untrusted Markdown without running HTML', async ({ page }) => {
  await signedIn(page.context());
  await page.context().route(/supabase\.co\/rest\/v1\/(campaign_sessions|session_recaps|lore_entries)/, (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (path.endsWith('/campaign_sessions')) return json([{ id: 's1', starts_at: '2026-12-01T20:00:00Z', note: '' }]);
    if (path.endsWith('/session_recaps')) return json([{
      session_id: 's1', published_at: '2026-12-02T00:00:00Z',
      body: '<script>window.recapRan = true</script><img src=x onerror="window.recapRan = true">Safe recap'
    }]);
    return json([]);
  });
  await openAs(page);
  await page.goto(campaignUrl('timeline'));
  const recap = page.locator('.recap');
  await expect(recap).toContainText('Safe recap');
  expect(await recap.locator('script, [onerror]').count()).toBe(0);
  expect(await page.evaluate(() => (window as Window & { recapRan?: boolean }).recapRan)).toBeUndefined();
});
