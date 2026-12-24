import { openAs, campaignUrl } from './campaign-access.ts';
import { expect, test, type Page, type Route } from '@playwright/test';
import { signedIn } from './signed-in.ts';

const campaignId = '00000000-0000-4000-8000-000000000001';
const existing = { id: 'party-1', author_id: 'runner', x: 1200, y: 800,
  label: 'Back door', note: 'Quiet entrance', category: 'lead', lore_entry_id: null };

async function fakePins(page: Page, isGm = false) {
  const state = { enabled: true, rows: [existing] as typeof existing[], writes: [] as Record<string, unknown>[] };
  await page.route(/supabase\.co\/rest\/v1\//, (route: Route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (path.endsWith('/rpc/is_campaign_gm')) return json(isGm);
    if (path.endsWith('/rpc/can_use_player_pins')) return json(!isGm && state.enabled);
    if (path.endsWith('/campaigns')) {
      if (req.method() === 'PATCH') { state.enabled = JSON.parse(req.postData() ?? '{}').player_pins_enabled; return json([]); }
      return json({ id: campaignId, player_pins_enabled: state.enabled });
    }
    if (path.endsWith('/player_map_pins')) {
      if (req.method() === 'GET') return json(isGm || !state.enabled ? [] : state.rows);
      const body = JSON.parse(req.postData() ?? '{}');
      state.writes.push(body);
      const row = { ...body, id: 'party-2', author_id: 'runner' };
      state.rows.push(row);
      return json(row);
    }
    return route.fallback();
  });
  await openAs(page, {role:isGm ? 'gm' : 'player'});
  return state;
}

test('player adds a party pin on a phone and keeps GM places separate', async ({ page }) => {
  await signedIn(page.context());
  const state = await fakePins(page);
  await page.goto(campaignUrl('map'));
  await page.getByRole('button', { name: 'LAYERS' }).click();
  const layers = page.getByRole('dialog', { name: 'Layers' });
  await layers.getByRole('button', { name: 'PARTY PINS' }).click();
  await layers.getByRole('button', { name: 'Close Layers' }).click();
  await expect(page.locator('g.party-marker')).toHaveCount(1);
  await page.getByRole('button', { name: '+ PARTY PIN' }).click();
  const map = (await page.getByRole('application', { name: /interactive map/ }).boundingBox())!;
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2);
  const editor = page.getByRole('dialog', { name: 'Party pin' });
  await editor.getByLabel('NAME').fill('Rooftop lookout');
  await editor.getByRole('textbox', { name: 'NOTE', exact: true }).fill('Good sight line');
  await editor.getByRole('button', { name: 'SAVE PARTY PIN' }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({ campaign_id: campaignId, label: 'Rooftop lookout', note: 'Good sight line' });
  await expect(page.getByLabel('Selected party pin')).toContainText('Rooftop lookout');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('GM can turn party pins off without receiving their rows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page.context(), 'gm');
  const state = await fakePins(page, true);
  await page.goto(campaignUrl('map'));
  await page.getByRole('button', { name: 'LAYERS' }).click();
  const layers = page.getByRole('dialog', { name: 'Layers' });
  await expect(layers.getByRole('button', { name: 'PARTY PINS' })).toHaveCount(0);
  await expect(page.locator('g.party-marker')).toHaveCount(0);
  await layers.getByLabel('ALLOW PLAYER MAP PINS').uncheck();
  await expect.poll(() => state.enabled).toBe(false);
});
