import { expect, test, type Page } from '@playwright/test';
import { campaignUrl, openAs } from './campaign-access.ts';

const campaign = '00000000-0000-4000-8000-000000000001';
const ref = 'hntlvhspyllaaidvxlox';

async function connect(page: Page) {
  await page.addInitScript((key) => {
    const now = Math.floor(Date.now() / 1000);
    localStorage.setItem(`sb-${key}-auth-token`, JSON.stringify({
      access_token: 'gm-token', refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600,
      expires_at: now + 3600,
      user: { id: 'gm', aud: 'authenticated', email: 'gm@example.com', app_metadata: {}, user_metadata: {}, created_at: '' }
    }));
  }, ref);
  let date: { start_date: string; game_date: string } | null = null;
  const events: { id: string; event_date: string; title: string; note: string; kind: string }[] = [];
  const changes: string[] = [];
  const starts: string[] = [];
  await page.route(/supabase\.co/, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (path.endsWith('/rpc/is_campaign_gm')) return json(true);
    if (path.endsWith('/rpc/set_game_date')) {
      const body = JSON.parse(request.postData() ?? '{}');
      changes.push(body.p_date);
      date = { start_date: date?.start_date ?? body.p_date, game_date: body.p_date };
      return json(body.p_date);
    }
    if (path.endsWith('/rpc/set_campaign_start')) {
      const body = JSON.parse(request.postData() ?? '{}');
      starts.push(body.p_date);
      date = { start_date: body.p_date, game_date: date!.game_date };
      return json(body.p_date);
    }
    if (path.endsWith('/campaign_calendar')) return json(date);
    if (path.endsWith('/calendar_events')) {
      if (request.method() === 'POST') {
        events.push({ id: 'event-1', ...JSON.parse(request.postData() ?? '{}') });
        return json(null);
      }
      return json(events);
    }
    return json([]);
  });
  await openAs(page, { id: campaign, role: 'gm' });
  return { changes, starts };
}

test('GM sets a campaign date, moves it back, and keeps dated reminders as notes on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { changes, starts } = await connect(page);
  await page.goto(campaignUrl('calendar', campaign));
  await expect(page.getByText('The GM has not set the campaign start date yet.')).toBeVisible();
  await page.getByLabel('START DATE').fill('2045-03-01');
  await page.getByRole('button', { name: 'SET', exact: true }).click();
  await expect(page.getByText('Day 1 of the campaign')).toBeVisible();
  await page.getByRole('button', { name: 'ADVANCE 1 DAY' }).click();
  await expect(page.getByText('Day 2 of the campaign')).toBeVisible();
  await page.getByLabel('SET DATE').fill('2045-03-01');
  await page.getByRole('button', { name: 'SET', exact: true }).click();
  await expect(page.getByText('Day 1 of the campaign')).toBeVisible();
  await page.getByLabel('DATE', { exact: true }).fill('2045-03-31');
  await page.getByLabel('TITLE').fill('Rent is due');
  await page.getByRole('button', { name: 'SAVE', exact: true }).click();
  await expect(page.getByText('Rent is due')).toBeVisible();
  await expect(page.getByText('IN 30 DAYS')).toBeVisible();
  await page.getByText('CHANGE START DATE').click();
  await page.getByLabel('CAMPAIGN START').fill('2045-02-20');
  await page.getByRole('button', { name: 'SAVE START DATE' }).click();
  await expect(page.getByText('Day 10 of the campaign')).toBeVisible();
  await expect(page.getByText('IN 30 DAYS')).toBeVisible();
  expect(changes).toEqual(['2045-03-01', '2045-03-02', '2045-03-01']);
  expect(starts).toEqual(['2045-02-20']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
