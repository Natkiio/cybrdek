import { openAs, campaignUrl } from './campaign-access.ts';
import { expect, test, type Page, type Route } from '@playwright/test';
import { signedIn } from './signed-in.ts';

// The party stash (#76) against a fake server that keeps the stash in memory:
// eb and an item go from the sheet to the stash and back, and each move is logged.
const campaignId = '00000000-0000-4000-8000-000000000001';
const rook = {
	id: 'rook',
	name: 'Rook',
	rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 },
	skills: {},
	extra: {
		role: 'solo',
		eb: 1000,
		gear: [{ id: 'g1', kind: 'weapon', name: 'Militech Avenger', weaponType: 'heavy-pistol', skill: 'handgun', damage: '3d6', rof: 2, magazine: 8, ammo: 3 }]
	}
};

async function fakeStash(page: Page, loseReplies = false) {
	await openAs(page);
	const ops = new Set<string>();
	const stash = { loseReplies, moves: 0, eb: 200, items: [] as { id: string; name: string; item: Record<string, unknown>; added_at: string }[], ledger: [] as Record<string, unknown>[] };
	// The account's copy of Rook in the cloud, which the stash functions change.
	const cloud = { data: structuredClone(rook) as typeof rook & { extra: Record<string, unknown> }, updated_at: 1000 };
	const changed = (extra: Record<string, unknown>) => {
		cloud.data = { ...cloud.data, extra: { ...cloud.data.extra, ...extra } };
		cloud.updated_at = Date.now() + 60_000;
	};
	const log = (action: string, extra: Record<string, unknown>) => stash.ledger.unshift({
		id: stash.ledger.length + 1, actor_name: 'Kai', character_name: 'Rook', action, amount: null, item_name: null, note: '',
		created_at: new Date().toISOString(), ...extra
	});
	const json = (route: Route, value: unknown, status = 200) =>
		route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
	await page.context().route(/supabase\.co\/rest\/v1\/(party_|campaign_members|characters|rpc\/(stash_|my_characters|save_character))/, (route) => {
		const url = new URL(route.request().url());
		const body = JSON.parse(route.request().postData() ?? '{}');
		const gear = (cloud.data.extra.gear ?? []) as { id: string; name: string }[];
		if (url.pathname.endsWith('/campaign_members')) return json(route, { role: 'player' });
		if (url.pathname.endsWith('/characters')) return json(route, [{ id: 'rook', data: cloud.data, campaign_id: campaignId }]);
		if (url.pathname.endsWith('/my_characters')) return json(route, [{ id: 'rook', data: cloud.data, updated_at: cloud.updated_at, deleted_at: null }]);
		if (url.pathname.endsWith('/save_character')) {
			cloud.data = body.character_data;
			cloud.updated_at = body.saved_at;
			return json(route, body.saved_at);
		}
		if (url.pathname.endsWith('/party_stash')) return json(route, { eb: stash.eb });
		if (url.pathname.endsWith('/party_stash_items')) return json(route, stash.items);
		if (url.pathname.endsWith('/party_ledger')) return json(route, stash.ledger);
		if (url.pathname.endsWith('/stash_move_eb')) {
			// Like the database: a move sent again under the same op id is not repeated.
			if (ops.has(body.op)) return json(route, stash.eb);
			ops.add(body.op);
			stash.moves++;
			if (stash.eb + body.amount < 0) return json(route, { code: 'P0001', message: 'not enough' }, 400);
			stash.eb += body.amount;
			changed({ eb: (cloud.data.extra.eb as number) - body.amount });
			log(body.amount > 0 ? 'put_eb' : 'take_eb', { amount: body.amount, note: body.note });
			return stash.loseReplies ? route.abort('connectionreset') : json(route, stash.eb);
		}
		if (url.pathname.endsWith('/stash_put_item')) {
			const { id: _id, ...item } = gear.find((g) => g.id === body.gear_id)!;
			stash.items.push({ id: `s${stash.items.length + 1}`, name: item.name, item, added_at: new Date().toISOString() });
			changed({ gear: gear.filter((g) => g.id !== body.gear_id) });
			log('put_item', { item_name: item.name });
			return json(route, stash.items.at(-1)!.id);
		}
		if (url.pathname.endsWith('/stash_add_loot')) {
			stash.items.push({ id: `s${stash.items.length + 1}`, name: body.item_name,
				item: { kind: 'item', name: body.item_name, quantity: body.quantity }, added_at: new Date().toISOString() });
			log('add_loot', { item_name: body.item_name, character_name: null });
			return json(route, stash.items.at(-1)!.id);
		}
		if (url.pathname.endsWith('/stash_take_item')) {
			const found = stash.items.find((i) => i.id === body.stash_item);
			if (!found) return json(route, { code: 'P0002', message: 'taken' }, 400);
			stash.items = stash.items.filter((i) => i !== found);
			changed({ gear: [...gear, { ...found.item, id: 'from-stash' }] });
			log('take_item', { item_name: found.name });
			return json(route, null);
		}
		return json(route, []);
	});
	return stash;
}

async function seed(page: Page) {
	await page.goto('/characters');
	await expect(page.getByRole('heading', { name: 'CHARACTERS' })).toBeVisible();
	await page.evaluate((c) => new Promise<void>((resolve, reject) => {
		const db = indexedDB.open('cybrdek');
		db.onerror = () => reject(db.error);
		db.onsuccess = () => {
			const tx = db.result.transaction('characters', 'readwrite');
			tx.objectStore('characters').put({ ...c, updatedAt: 1000, ownerId: 'runner', remoteAt: 1000, rev: 'r1' });
			tx.oncomplete = () => { db.result.close(); resolve(); };
		};
	}), rook);
}

const sheetEb = (page: Page) => page.evaluate(() => new Promise<unknown>((resolve) => {
	const db = indexedDB.open('cybrdek');
	db.onsuccess = () => {
		const get = db.result.transaction('characters').objectStore('characters').get('rook');
		get.onsuccess = () => { db.result.close(); resolve(get.result.extra); };
	};
})) as Promise<{ eb: number; gear: { name: string; id: string }[] }>;

test('a player moves eb and an item through the stash on a phone', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await signedIn(page.context());
	const stash = await fakeStash(page);
	await seed(page);
	await page.goto(campaignUrl('stash'));

	await expect(page.getByRole('heading', { name: 'STASH', exact: true })).toBeVisible();
	await expect(page.getByText('1,000 eb on hand.')).toBeVisible();
	await expect(page.locator('.pot .value')).toHaveText('200');

	await page.getByLabel('Amount of eb').fill('300');
	await page.getByLabel('Note (optional)').fill('ammo run');
	await page.getByRole('button', { name: 'PUT IN' }).first().click();
	await expect(page.getByRole('status')).toHaveText('Put 300 eb in the stash.');
	await expect(page.locator('.pot .value')).toHaveText('500');
	await expect(page.getByText('700 eb on hand.')).toBeVisible();
	await expect(page.locator('.ledger')).toContainText('PUT IN 300 eb');
	await expect(page.locator('.ledger')).toContainText('“ammo run”');

	await page.getByLabel('Item from the sheet').selectOption({ label: 'Militech Avenger' });
	await page.getByRole('button', { name: 'PUT IN' }).last().click();
	await expect(page.getByRole('status')).toHaveText('Militech Avenger is in the stash.');
	expect((await sheetEb(page)).gear).toEqual([]);
	await expect(page.locator('.items')).toContainText('WEAPON · 3d6');

	await page.getByRole('button', { name: 'Take Militech Avenger' }).click();
	await expect(page.getByRole('status')).toHaveText("Militech Avenger added to Rook's gear.");
	const after = await sheetEb(page);
	expect(after.eb).toBe(700);
	expect(after.gear.map((g) => g.name)).toEqual(['Militech Avenger']);
	expect(after.gear[0].id).toBe('from-stash');
	expect(stash.items).toEqual([]);

	await page.getByLabel('Amount of eb').fill('9999');
	await page.getByRole('button', { name: 'TAKE', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText('The stash does not have that much eb.');
	expect((await sheetEb(page)).eb).toBe(700);
	expect(await page.locator('body').evaluate((b) => b.scrollWidth)).toBeLessThanOrEqual(360);
});

test('loot can be added without a character', async ({ page }) => {
	await signedIn(page.context());
	await fakeStash(page);
	await page.goto(campaignUrl('stash'));
	await page.getByLabel('Loot name').fill('Corp ID card');
	await page.getByLabel('Quantity').fill('2');
	await page.getByRole('button', { name: 'ADD LOOT' }).click();
	await expect(page.getByRole('status')).toHaveText('Corp ID card added to the stash.');
	await expect(page.locator('.items')).toContainText('×2');
	await expect(page.locator('.ledger')).toContainText('ADDED LOOT Corp ID card');
});

test('a move the server made whose reply was lost still reaches the sheet', async ({ page }) => {
	await signedIn(page.context());
	const stash = await fakeStash(page, true);
	await seed(page);
	await page.goto(campaignUrl('stash'));
	await expect(page.getByText('1,000 eb on hand.')).toBeVisible();
	await page.getByLabel('Amount of eb').fill('300');
	await page.getByRole('button', { name: 'PUT IN' }).first().click();
	await expect(page.getByRole('status')).toContainText('may or may not have gone through');
	// The sync after the move brought the cloud's sheet down anyway.
	await expect(page.getByText('700 eb on hand.')).toBeVisible();
	expect((await sheetEb(page)).eb).toBe(700);
	await expect(page.locator('.pot .value')).toHaveText('500');

	// Trying the same move again, even after a reload, sends the same op id, so it is not done twice.
	stash.loseReplies = false;
	await page.reload();
	await expect(page.getByText('700 eb on hand.')).toBeVisible();
	await page.getByLabel('Amount of eb').fill('300');
	await page.getByRole('button', { name: 'PUT IN' }).first().click();
	await expect(page.locator('.pot .value')).toHaveText('500');
	expect(stash.moves).toBe(1);
	expect((await sheetEb(page)).eb).toBe(700);

	// A new move afterwards is a new op and goes through.
	await page.getByLabel('Amount of eb').fill('300');
	await page.getByRole('button', { name: 'PUT IN' }).first().click();
	await expect(page.locator('.pot .value')).toHaveText('800');
	expect(stash.moves).toBe(2);
});
