import { expect, test, type Page, type Route } from '@playwright/test';
import { campaignUrl, openAs } from './campaign-access.ts';

// The battle table (#177) against a fake Supabase that keeps scenes and tokens
// in memory. Who may see and move what is tested on real Postgres in
// tests/db/battle-table.test.ts; this checks the page does the right thing.
const REF = 'hntlvhspyllaaidvxlox';
const GAME = 'c0000000-0000-4000-8000-000000000177';
const MAP = 'm0000000-0000-4000-8000-000000000001';
const SCENE = 's0000000-0000-4000-8000-000000000001';
const ME = 'u1';
// A 1×1 PNG: the board stretches it to the map's size.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

interface FakeToken { id: string; scene_id: string; label: string; owner_id: string | null; character_id: string | null;
	x: number; y: number; size: number; color: string; hidden: boolean; revision: number }

function world() {
	return {
		moves: [] as { token: string; x: number; y: number; seen: number }[],
		patches: [] as Record<string, unknown>[],
		fog: false,
		reveals: [] as { id: string; x: number; y: number; w: number; h: number }[],
		revealWrites: [] as unknown[],
		tokensDown: false,
		revealsDown: false,
		tokens: [
			{ id: 't-rook', scene_id: SCENE, label: 'Rook', owner_id: ME, character_id: 'rook', x: 245, y: 245, size: 1, color: 'white', hidden: false, revision: 1 },
			{ id: 't-ganger', scene_id: SCENE, label: 'Ganger', owner_id: null, character_id: null, x: 805, y: 385, size: 1, color: 'red', hidden: false, revision: 1 },
			{ id: 't-sniper', scene_id: SCENE, label: 'Sniper', owner_id: null, character_id: null, x: 1225, y: 105, size: 1, color: 'red', hidden: true, revision: 1 }
		] as FakeToken[]
	};
}

async function setup(page: Page, role: 'gm' | 'player', state: ReturnType<typeof world>) {
	await page.context().route(/supabase\.co/, async (route: Route) => {
		const req = route.request();
		const url = new URL(req.url());
		const path = url.pathname;
		const json = (value: unknown, status = 200) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
		if (path.endsWith('/rpc/is_campaign_gm')) return json(role === 'gm');
		if (path.endsWith('/campaign_members')) return json({ role });
		if (path.endsWith('/campaign_maps')) return json([{ id: MAP, name: 'Warehouse', width: 1400, height: 700, active: false }]);
		if (path.includes('/storage/v1/object/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
		if (path.endsWith('/vtt_scenes')) {
			if (req.method() === 'PATCH') {
				const change = JSON.parse(req.postData() ?? '{}');
				state.patches.push({ scene: true, ...change });
				if ('fog' in change) state.fog = change.fog;
				return route.fulfill({ status: 204 });
			}
			return json([{ id: SCENE, map_id: MAP, name: 'Warehouse shootout', grid_size: 70, grid_x: 0, grid_y: 0, active: true, fog: state.fog }]);
		}
		if (path.endsWith('/vtt_reveals')) {
			if (req.method() === 'POST') {
				const body = JSON.parse(req.postData() ?? '{}');
				state.revealWrites.push({ insert: { x: body.x, y: body.y, w: body.w, h: body.h } });
				state.reveals.push({ id: `r${state.reveals.length + 1}`, x: body.x, y: body.y, w: body.w, h: body.h });
				return route.fulfill({ status: 201 });
			}
			if (req.method() === 'DELETE') {
				const id = url.searchParams.get('id')?.replace('eq.', '');
				state.revealWrites.push({ delete: id ?? 'all' });
				state.reveals = id ? state.reveals.filter((r) => r.id !== id) : [];
				return route.fulfill({ status: 204 });
			}
			if (state.revealsDown) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' });
			return json(state.reveals);
		}
		if (path.endsWith('/vtt_tokens')) {
			if (state.tokensDown && req.method() === 'GET')
				return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' });
			if (req.method() === 'PATCH') {
				const change = JSON.parse(req.postData() ?? '{}');
				const id = url.searchParams.get('id')?.replace('eq.', '');
				state.patches.push({ id, ...change });
				state.tokens = state.tokens.map((t) => (t.id === id ? { ...t, ...change, revision: t.revision + 1 } : t));
				return route.fulfill({ status: 204 });
			}
			// Like row-level security: players never receive hidden tokens, nor
			// (with fog on) tokens outside the revealed areas, except their own.
			const inView = (t: FakeToken) => !state.fog || t.owner_id === ME ||
				state.reveals.some((r) => t.x >= r.x && t.x <= r.x + r.w && t.y >= r.y && t.y <= r.y + r.h);
			return json(state.tokens.filter((t) => role === 'gm' || (!t.hidden && inView(t))));
		}
		if (path.endsWith('/rpc/vtt_move_token')) {
			const body = JSON.parse(req.postData() ?? '{}');
			const t = state.tokens.find((x) => x.id === body.token)!;
			if (body.seen !== t.revision) return json({ code: 'P0010', message: 'Someone else moved that token.' }, 400);
			state.moves.push(body);
			Object.assign(t, { x: body.x, y: body.y, revision: t.revision + 1 });
			return json(t.revision);
		}
		if (path.endsWith('/characters')) return json([]);
		return json(path.includes('/auth/') ? {} : []);
	});
	await page.addInitScript(([ref, game, me]) => {
		localStorage.setItem('cybrdek:campaign', JSON.stringify({ id: game, name: 'Home Game' }));
		localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({
			access_token: 'test-token', refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600,
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			user: { id: me, aud: 'authenticated', email: 'someone@example.com', app_metadata: {}, user_metadata: {}, created_at: '' }
		}));
	}, [REF, GAME, ME]);
	await openAs(page, { id: GAME, name: 'Home Game', role });
}

const tokenNamed = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) });

/** Click the board a number of squares to the right of a token. */
async function tapRightOf(page: Page, name: string, squares: number) {
	const box = (await tokenNamed(page, name).boundingBox())!;
	// The token's face is a little smaller than its square, so measure one square from the grid scale instead.
	const scale = await page.locator('.stage').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
	await page.mouse.click(box.x + box.width / 2 + squares * 70 * scale, box.y + box.height / 2);
}

test('a player sees the table on a phone and moves only their own token', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	const state = world();
	await setup(page, 'player', state);
	await page.goto(campaignUrl('battle', GAME));
	await expect(tokenNamed(page, 'Rook')).toBeVisible();
	await expect(tokenNamed(page, 'Ganger')).toBeVisible();
	await expect(page.getByRole('button', { name: /^Sniper/ })).toHaveCount(0);
	await expect(page.getByText('Your token: tap it, then tap a square.', { exact: false })).toBeVisible();

	// Someone else's token can be selected but not moved.
	await tokenNamed(page, 'Ganger').click();
	await tapRightOf(page, 'Ganger', 2);
	expect(state.moves).toEqual([]);

	// Tap your token, then a square two to the right.
	await tokenNamed(page, 'Rook').click();
	await expect(tokenNamed(page, 'Rook')).toHaveAttribute('aria-pressed', 'true');
	await tapRightOf(page, 'Rook', 2);
	await expect.poll(() => state.moves).toEqual([{ token: 't-rook', x: 385, y: 245, seen: 1 }]);

	// No sideways scrolling on a 360px phone.
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('a move from a stale view is refused and the token jumps to where it really is', async ({ page }) => {
	const state = world();
	await setup(page, 'player', state);
	await page.goto(campaignUrl('battle', GAME));
	await expect(tokenNamed(page, 'Rook')).toBeVisible();
	// The GM moves Rook while this player's screen still shows the old spot.
	Object.assign(state.tokens[0], { x: 595, y: 245, revision: 2 });
	await tokenNamed(page, 'Rook').focus();
	await page.keyboard.press('ArrowDown');
	await expect(page.getByRole('status')).toHaveText('Someone else moved that token first. The table has been refreshed.');
	expect(state.moves).toEqual([]);
	await expect(tokenNamed(page, 'Rook')).toHaveAttribute('transform', 'translate(595 245)');
	// After the refetch it moves from the right revision.
	await page.keyboard.press('ArrowDown');
	await expect.poll(() => state.moves).toEqual([{ token: 't-rook', x: 595, y: 315, seen: 2 }]);
});

test('the GM sees hidden tokens and can show one to players', async ({ page }) => {
	const state = world();
	await setup(page, 'gm', state);
	await page.goto(campaignUrl('battle', GAME));
	await expect(tokenNamed(page, 'Sniper')).toHaveAttribute('aria-label', 'Sniper, hidden from players, arrow keys move it');
	await tokenNamed(page, 'Sniper').click();
	await page.getByRole('button', { name: 'SHOW TO PLAYERS' }).click();
	await expect.poll(() => state.patches).toEqual([{ id: 't-sniper', hidden: false }]);
	await expect(tokenNamed(page, 'Sniper')).toHaveAttribute('aria-label', 'Sniper, arrow keys move it');
	// The GM moves any token, here with the keyboard.
	await tokenNamed(page, 'Ganger').focus();
	await page.keyboard.press('ArrowLeft');
	await expect.poll(() => state.moves).toEqual([{ token: 't-ganger', x: 735, y: 385, seen: 1 }]);
});

test('a token the GM hides disappears for players as soon as the table signal ticks', async ({ page }) => {
	const state = world();
	await setup(page, 'player', state);
	// A fake Realtime socket. The page should subscribe to the per-campaign signal only, never to token rows.
	const subscribed: string[] = [];
	let tick = () => {};
	await page.routeWebSocket(/supabase\.co/, (ws) => {
		ws.onMessage((message) => {
			const [join, ref, topic, event, payload] = JSON.parse(String(message));
			if (event === 'phx_join') {
				const filters = payload.config.postgres_changes as { table: string }[];
				subscribed.push(...filters.map((f) => f.table));
				ws.send(JSON.stringify([join, ref, topic, 'phx_reply', { status: 'ok', response: { postgres_changes: filters.map((f) => ({ ...f, id: 1 })) } }]));
				if (filters.some((f) => f.table === 'vtt_table_signals')) tick = () => ws.send(JSON.stringify([join, null, topic, 'postgres_changes', { ids: [1], data: {
					schema: 'public', table: 'vtt_table_signals', type: 'UPDATE', commit_timestamp: new Date().toISOString(),
					columns: [], record: { campaign_id: GAME, revision: 2 }, old_record: {}, errors: null } }]));
			} else if (event === 'heartbeat') ws.send(JSON.stringify([null, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
		});
	});
	await page.goto(campaignUrl('battle', GAME));
	await expect(tokenNamed(page, 'Ganger')).toBeVisible();
	await expect.poll(() => subscribed.filter((t) => t.startsWith('vtt_'))).toEqual(['vtt_table_signals']);
	state.tokens[1].hidden = true; // the GM hides Ganger
	tick();
	// Well inside the 30 s poll: the signal alone made the page refetch.
	await expect(tokenNamed(page, 'Ganger')).toHaveCount(0, { timeout: 3000 });
});

test('the ruler measures in squares and metres, and reads a weapon’s DV', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	const state = world();
	await setup(page, 'player', state);
	await page.goto(campaignUrl('battle', GAME));
	await expect(tokenNamed(page, 'Rook')).toBeVisible();
	const readout = page.locator('.readout');

	// Select your token, then turn the ruler on: it starts from the token.
	await tokenNamed(page, 'Rook').click();
	await page.getByRole('button', { name: 'RULER' }).click();
	await expect(page.getByRole('button', { name: 'RULER' })).toHaveAttribute('aria-pressed', 'true');
	await expect(readout).toHaveText('Now tap where to measure to.');
	// Four squares right is 8 m: past point blank.
	await tapRightOf(page, 'Rook', 4);
	await expect(readout).toHaveText('4 SQ · 8 M');
	// The ruler measures, it never moves anything.
	expect(state.moves).toEqual([]);

	await page.getByLabel('Weapon').selectOption('heavy-pistol');
	await expect(readout).toHaveText('4 SQ · 8 M · DV 15');
	await page.getByLabel('Weapon').selectOption('assault-rifle');
	await page.getByLabel('Autofire').check();
	await expect(readout).toHaveText('4 SQ · 8 M · DV 20 AUTOFIRE');

	// Drag to measure: Rook to Ganger is 8 across and 2 down, so 8 squares (diagonals count as one).
	const from = (await tokenNamed(page, 'Rook').boundingBox())!;
	const to = (await tokenNamed(page, 'Ganger').boundingBox())!;
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
	await page.mouse.up();
	await expect(readout).toHaveText('8 SQ · 16 M · DV 17 AUTOFIRE');
	expect(state.moves).toEqual([]);

	// Off again: tapping a square moves the selected token as before.
	await page.getByRole('button', { name: 'RULER' }).click();
	await expect(readout).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('with fog on, a player sees only revealed areas and their own token', async ({ page }) => {
	const state = world();
	state.fog = true;
	state.reveals = [{ id: 'r1', x: 700, y: 280, w: 210, h: 210 }]; // around the Ganger
	state.tokens[1].x = 1295; // the Ganger stands outside it
	await setup(page, 'player', state);
	await page.goto('/vtt');
	await expect(tokenNamed(page, 'Rook')).toBeVisible(); // their own, even in the fog
	await expect(page.getByRole('button', { name: /^Ganger/ })).toHaveCount(0);
	await expect(page.locator('rect.fog')).toHaveCount(1);
	await expect(page.locator('rect.fog')).not.toHaveClass(/gm/); // fully dark for players
	await expect(page.getByRole('region', { name: 'Fog of war' })).toHaveCount(0); // no GM controls
});

test('the GM turns fog on, reveals by dragging or tapping, and covers areas again', async ({ page }) => {
	const state = world();
	await setup(page, 'gm', state);
	await page.goto('/vtt');
	await expect(tokenNamed(page, 'Rook')).toBeVisible();
	await page.getByLabel('Hide the map from players except what you reveal').check();
	await expect.poll(() => state.patches).toContainEqual({ scene: true, fog: true });
	await expect(page.locator('rect.fog.gm')).toHaveCount(1); // the GM sees through it, dimmed
	await expect(page.getByText('Nothing revealed yet: players see only their own tokens.')).toBeVisible();

	await page.getByRole('button', { name: 'REVEAL AREAS' }).click();
	// The board scrolls back into view on a phone.
	await expect(page.locator('.viewport')).toBeInViewport({ ratio: 0.9 });
	await page.waitForTimeout(400); // let the smooth scroll settle before measuring
	// Drag from Rook's square to two squares right and one down: the area snaps to whole squares.
	const rook = (await tokenNamed(page, 'Rook').boundingBox())!;
	const scale = await page.locator('.stage').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
	const sx = rook.x + rook.width / 2 - 20 * scale;
	const sy = rook.y + rook.height / 2 - 20 * scale;
	await page.mouse.move(sx, sy);
	await page.mouse.down();
	await page.mouse.move(sx + 140 * scale, sy + 70 * scale, { steps: 6 });
	await page.mouse.up();
	await expect.poll(() => state.revealWrites).toEqual([{ insert: { x: 210, y: 210, w: 140, h: 70 } }]);
	// Nothing moved while revealing.
	expect(state.moves).toEqual([]);

	// A tap reveals one square.
	await page.mouse.click(sx + 210 * scale, sy); // map x 435: the square from 420
	await expect.poll(() => state.revealWrites.length).toBe(2);
	expect(state.revealWrites[1]).toEqual({ insert: { x: 420, y: 210, w: 70, h: 70 } });
	await expect(page.getByRole('list', { name: 'Revealed areas' }).getByRole('listitem')).toHaveCount(2);

	await page.getByRole('button', { name: 'Cover area 1 again' }).click();
	await expect.poll(() => state.revealWrites[2]).toEqual({ delete: 'r1' });
	await page.getByRole('button', { name: 'COVER ALL' }).click();
	await page.getByRole('button', { name: 'COVER ALL 1?' }).click();
	await expect.poll(() => state.revealWrites[3]).toEqual({ delete: 'all' });
});

test("a player's board clears instead of showing stale tokens when a refresh fails", async ({ page }) => {
	const state = world();
	await setup(page, 'player', state);
	await page.goto('/vtt');
	await expect(tokenNamed(page, 'Ganger')).toBeVisible();
	state.tokensDown = true;
	// Coming back to the tab refetches.
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(page.getByRole('status')).toHaveText('The battle table needs a connection. Try again.');
	await expect(page.getByRole('button', { name: /^Ganger/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Rook/ })).toHaveCount(0);
	state.tokensDown = false;
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(tokenNamed(page, 'Ganger')).toBeVisible();
});

test('under fog, a failed read of the revealed areas hides the tokens too', async ({ page }) => {
	const state = world();
	state.fog = true;
	state.reveals = [{ id: 'r1', x: 700, y: 280, w: 210, h: 210 }]; // around the Ganger
	await setup(page, 'player', state);
	await page.goto('/vtt');
	await expect(tokenNamed(page, 'Ganger')).toBeVisible();
	state.revealsDown = true; // the tokens still load, the areas don't
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(page.getByRole('status')).toHaveText('The battle table needs a connection. Try again.');
	await expect(page.getByRole('button', { name: /^Ganger/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Rook/ })).toHaveCount(0);
});

