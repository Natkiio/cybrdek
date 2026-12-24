import { campaignUrl } from './campaign-access.ts';
import { expect, test, type Page } from '@playwright/test';

// Discord (#86): the GM connects a webhook that never comes back to the page,
// and a player posts their own shared roll. Supabase and the Edge Function are faked.
const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const USER = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const HOOK = 'https://discord.com/api/webhooks/123456789012/abcdefghijklmnopqrstuvwxyz_1234';
const roll = (id: string, user: string, label: string) => ({
	id, campaign_id: CAMPAIGN, user_id: user, roller_name: user === USER ? 'Kai' : 'Vex', sequence: 1,
	created_at: new Date().toISOString(), rolled_at: new Date().toISOString(), character_id: null, label, kind: 'skill',
	result: { rolls: [7], modifier: 10, total: 17 }, hidden: false
});

async function fake(page: Page, isGm: boolean) {
	const state = { connected: false, saved: [] as unknown[], posts: [] as unknown[] };
	await page.addInitScript(({ user }) => {
		const now = Math.floor(Date.now() / 1000);
		localStorage.setItem('sb-hntlvhspyllaaidvxlox-auth-token', JSON.stringify({
			access_token: 'test-token', refresh_token: 'test-refresh', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
			user: { id: user, aud: 'authenticated', email: 'player@example.com', app_metadata: {}, user_metadata: {}, created_at: '' }
		}));
	}, { user: USER });
	await page.route(/supabase\.co/, async (route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
		const body = JSON.parse(req.postData() ?? '{}');
		if (path.endsWith('/rpc/is_campaign_gm') || path.endsWith('/rpc/is_gm')) return json(isGm);
		if (path.endsWith('/rpc/is_campaign_member')) return json(true);
		if (path.endsWith('/rpc/discord_enabled')) return json(state.connected);
		if (path.endsWith('/rpc/discord_status')) return json([{ connected: state.connected, hint: state.connected ? '…1234' : null, updated_at: null }]);
		if (path.endsWith('/rpc/set_discord_webhook')) {
			state.saved.push(body.url);
			state.connected = body.url !== null;
			return json(null);
		}
		if (path.endsWith('/functions/v1/discord-post')) {
			state.posts.push(body);
			return json({ ok: true });
		}
		if (path.endsWith('/campaign_members')) return json([{ campaign_id: CAMPAIGN, role: isGm ? 'gm' : 'player', display_name: 'Kai' }]);
		if (path.endsWith('/campaigns')) return json([{ id: CAMPAIGN, name: 'Voyage City', is_public: true }]);
		if (path.endsWith('/campaign_rolls')) return json([roll('r-mine', USER, 'Handgun'), roll('r-theirs', OTHER, 'Brawling')]);
		return json([]);
	});
	await page.routeWebSocket(/supabase\.co/, () => {});
	return state;
}

test('the GM connects Discord; the URL is never shown again', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const state = await fake(page, true);
	await page.goto(campaignUrl());
	const panel = page.locator('section.panel').filter({ has: page.getByText('DISCORD', { exact: true }) });
	await panel.getByLabel('Discord webhook URL').fill('https://example.com/nope');
	await panel.getByRole('button', { name: 'CONNECT' }).click();
	await expect(panel.getByRole('alert')).toContainText('Paste the whole webhook URL');
	expect(state.saved).toEqual([]);
	await panel.getByLabel('Discord webhook URL').fill(HOOK);
	await panel.getByRole('button', { name: 'CONNECT' }).click();
	await expect(panel.getByText('CONNECTED', { exact: true })).toBeVisible();
	await expect(panel).toContainText('webhook …1234');
	await expect(panel.getByLabel('Discord webhook URL')).toHaveValue('');
	expect(await page.content()).not.toContain('abcdefghijklmnopqrstuvwxyz');
	await panel.getByRole('button', { name: 'SEND TEST' }).click();
	await expect(panel.getByRole('status')).toHaveText('Test sent. Check the channel.');
	expect(state.posts).toEqual([{ campaign: CAMPAIGN, kind: 'test', source: null }]);
});

test("a player posts their own shared roll, not someone else's", async ({ page }) => {
	const state = await fake(page, false);
	state.connected = true;
	await page.goto(campaignUrl('dice'));
	const mine = page.locator('li').filter({ hasText: 'Handgun' });
	const theirs = page.locator('li').filter({ hasText: 'Brawling' });
	await expect(mine).toBeVisible();
	await expect(theirs.getByRole('button', { name: 'Post this roll to Discord' })).toHaveCount(0);
	await mine.getByRole('button', { name: 'Post this roll to Discord' }).click();
	await expect(mine.getByRole('status')).toHaveText('POSTED');
	await expect(mine.getByRole('button', { name: 'Post this roll to Discord' })).toHaveCount(0);
	expect(state.posts).toEqual([{ campaign: CAMPAIGN, kind: 'roll', source: 'r-mine' }]);
});
