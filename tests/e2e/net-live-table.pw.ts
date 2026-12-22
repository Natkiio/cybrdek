import { expect, test, type Page, type Route } from '@playwright/test';
import { signedIn } from './signed-in.ts';

const campaign = '00000000-0000-4000-8000-000000000001';
const arch = '30000000-0000-4000-8000-000000000001';
const character = {
  id: 'rook', name: 'Rook', rulesetId: 'cyberpunk-red',
  stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 },
  skills: {}, extra: { role: 'netrunner', roleRank: 4, eb: 100 }
};
const floor = { id: 'entry', label: 'Entry', entries: [{ id: 'gate', type: 'password', name: 'Gate', refId: null, playerText: 'Locked gateway' }] };
const live = (id: string | null) => ({ architectureId: arch, architectureName: 'Relay', runnerName: 'Rook',
  isRunner: false, isGm: false, floorId: id, positionLabel: id ? 'Entry' : null, jackedIn: !!id,
  spent: id ? 2 : 0, floors: [floor] });

async function fake(page: Page, gm = false, initial: ReturnType<typeof live> | null = null) {
  const state = { run: initial, starts: [] as Record<string, unknown>[], ends: 0 };
  await page.route(/supabase\.co\/rest\/v1\//, (route: Route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (path.endsWith('/rpc/is_campaign_gm')) return json(gm);
    if (path.endsWith('/rpc/net_live_run_view')) return json({ run: state.run });
    if (path.endsWith('/rpc/campaign_net_architectures')) return json({ canManage: gm, architectures: gm
      ? [{ id: arch, name: 'Relay', revision: 1, gmNotes: '', floors: [{ ...floor, revealed: true, gmNotes: '', entries: [{ ...floor.entries[0], dv: 8, gmNotes: '' }] }] }] : [] });
    if (path.endsWith('/characters')) return json([{ user_id: 'runner', id: 'rook', data: character }]);
    if (path.endsWith('/rpc/start_net_live_run')) {
      state.starts.push(JSON.parse(request.postData() ?? '{}'));
      state.run = { ...live(null), isGm: true };
      return json(null);
    }
    if (path.endsWith('/rpc/end_net_live_run')) { state.ends++; state.run = null; return json(null); }
    return route.fallback();
  });
  return state;
}

test('GM starts and tracks a shared run from the Architecture screen on a phone', async ({ page }) => {
  await signedIn(page.context(), 'gm');
  const state = await fake(page, true);
  await page.goto('/net');
  await expect(page.getByLabel('Live NET tracking')).toContainText('No shared run');
  await page.getByLabel('Live NET tracking').getByRole('link', { name: 'TABLE VIEW' }).click();
  await expect(page.getByRole('heading', { name: 'TABLE VIEW', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'START SHARED RUN' }).click();
  await expect.poll(() => state.starts.length).toBe(1);
  expect(state.starts[0]).toMatchObject({ campaign, architecture: arch, runner: 'runner', character_id: 'rook' });
  await expect(page.getByRole('status')).toContainText('Waiting to Jack In');
  state.run = { ...live('entry'), isGm: true };
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('status')).toContainText('Entry · 2 NET Actions spent');
  await page.getByRole('button', { name: 'END SHARED RUN' }).click();
  await expect.poll(() => state.ends).toBe(1);
  await expect(page.getByText('No shared NET run is active.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('player sees only revealed read-only steps on a laptop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page.context(), 'member');
  await fake(page, false, live('entry'));
  await page.goto('/net/table');
  const path = page.getByRole('list', { name: 'Revealed NET path' });
  await expect(path).toContainText('Entry');
  await expect(path).toContainText('Locked gateway');
  await expect(path).toContainText('CURRENT');
  await expect(path).not.toContainText('HIDDEN FLOOR');
  await expect(page.getByText('GM CONTROL')).toHaveCount(0);
  await expect(path.getByRole('button')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const width of [390, 1280]) {
  test(`shared staircase highlights the chosen branch at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signedIn(page.context(), 'gm');
    const fork = {
      ...live('entry'), isGm: true,
      floors: [floor, { id: 'left', label: 'Left', entries: [] }, { id: 'right', label: 'Right', entries: [] }],
      connections: [{ from: 'entry', to: 'left' }, { from: 'entry', to: 'right' }],
      lockedExits: ['entry']
    };
    const state = await fake(page, true, fork);
    await page.goto('/net/table');
    const path = page.getByRole('list', { name: 'Revealed NET path' });
    await expect(path).toContainText('Blocked exits');
    await expect(path.locator('.level').nth(1).getByRole('article')).toHaveCount(2);
    const next = { ...fork, floorId: 'right', positionLabel: 'Right', lockedExits: [] };
    state.run = next;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('status')).toContainText('Right');
    await expect(path.getByRole('article').filter({ hasText: 'Right' }).last()).toContainText('CURRENT');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('a merge follows the deepest predecessor without overflow at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signedIn(page.context(), 'gm');
  const fork = {
    ...live('merge'), isGm: true, positionLabel: 'Bottom merge', arrivalFrom: 'deep',
    floors: [floor, { id: 'merge', label: 'Bottom merge', entries: [] },
      { id: 'left', label: 'Left', entries: [] }, { id: 'right', label: 'Right', entries: [] },
      { id: 'deep', label: 'Deeper right passage', entries: [] }],
    connections: [{ from: 'entry', to: 'left' }, { from: 'entry', to: 'right' },
      { from: 'right', to: 'deep' }, { from: 'left', to: 'merge' }, { from: 'deep', to: 'merge' }]
  };
  await fake(page, true, fork);
  await page.goto('/net/table');
  const path = page.getByRole('list', { name: 'Revealed NET path' });
  const levels = path.locator('.level');
  await expect(levels).toHaveCount(4);
  await expect(levels.nth(1).getByRole('article')).toHaveCount(2);
  await expect(levels.nth(2)).toContainText('Deeper right passage');
  await expect(levels.last()).toContainText('Bottom merge');
  await expect(levels.last()).toContainText('CURRENT');
  await expect(page.getByText('Arrived via Deeper right passage')).toBeVisible();
  expect(await levels.last().evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
