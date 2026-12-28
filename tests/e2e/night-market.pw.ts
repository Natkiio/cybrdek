import { openAs, campaignUrl } from './campaign-access.ts';
import { expect, test, type Page, type Route } from '@playwright/test';
import { findPlace } from './map-helpers.ts';
import { signedIn } from './signed-in.ts';

// The Night Market (#77): a shop pin's stock opens from its place card, and a
// purchase is made by the (fake) server, which changes the sheet in the cloud;
// the device syncs it back down.
const campaignId = '00000000-0000-4000-8000-000000000001';
const pawn = { id: 'pawn', x: 1000, y: 800, label: "Pyro's Pawn", lore_entry_id: null, visible: true, category: 'shop' };
const rook = {
	id: 'rook', name: 'Rook', rulesetId: 'cyberpunk-red',
	stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 }, skills: {},
	extra: { role: 'solo', eb: 250 }
};
const pistol = { kind: 'weapon', name: 'Heavy Pistol', weaponType: 'heavy-pistol', skill: 'handgun', damage: '3d6', rof: 2, magazine: 8, ammo: 8 };

async function fakeServer(page: Page, isGm: boolean, open: boolean) {
	const server = {
		open,
		stock: [{ id: 's1', name: 'Heavy Pistol', price: 100, quantity: 2, item: pistol }] as Record<string, unknown>[],
		sheet: { data: rook as Record<string, unknown>, updated_at: 1000 },
		writes: [] as unknown[]
	};
	const json = (route: Route, value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
	await page.context().route(/supabase\.co\/rest\/v1\//, (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const path = url.pathname;
		const body = JSON.parse(req.postData() ?? '{}');
		if (path.endsWith('/rpc/is_campaign_gm') || path.endsWith('/rpc/is_gm')) return json(route, isGm);
		if (path.endsWith('/map_pins')) {
			if (req.method() === 'PATCH') { server.open = body.shop_open; server.writes.push(body); return json(route, []); }
			return url.searchParams.get('select') === 'shop_open' ? json(route, { shop_open: server.open }) : json(route, [pawn]);
		}
		if (path.endsWith('/shop_stock')) {
			if (req.method() === 'POST') { server.stock.push({ id: `s${server.stock.length + 1}`, ...body }); server.writes.push(body); return json(route, [], 201); }
			return json(route, server.stock);
		}
		if (path.endsWith('/characters')) return json(route, [{ id: 'rook', data: server.sheet.data, campaign_id: campaignId }]);
		if (path.endsWith('/rpc/my_characters')) return json(route, [{ id: 'rook', data: server.sheet.data, updated_at: server.sheet.updated_at, deleted_at: null }]);
		if (path.endsWith('/rpc/save_character')) {
			server.sheet = { data: body.character_data, updated_at: body.saved_at };
			return json(route, body.saved_at);
		}
		if (path.endsWith('/rpc/buy_from_shop')) {
			if (!server.open) return json(route, { code: 'P0003', message: 'closed' }, 400);
			const line = server.stock.find((s) => s.id === body.stock)!;
			const extra = server.sheet.data.extra as Record<string, unknown>;
			server.sheet = {
				data: { ...server.sheet.data, extra: { ...extra, eb: (extra.eb as number) - (line.price as number),
					gear: [...((extra.gear as unknown[]) ?? []), { ...pistol, id: 'bought-1' }] } },
				updated_at: Date.now() + 60_000
			};
			line.quantity = (line.quantity as number) - 1;
			return json(route, server.sheet.updated_at);
		}
		return json(route, []);
	});
	await openAs(page, {role:isGm ? 'gm' : 'player'});
	return server;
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

const onDevice = (page: Page) => page.evaluate(() => new Promise<{ eb: number; gear?: { name: string }[] }>((resolve) => {
	const db = indexedDB.open('cybrdek');
	db.onsuccess = () => {
		const get = db.result.transaction('characters').objectStore('characters').get('rook');
		get.onsuccess = () => { db.result.close(); resolve(get.result.extra); };
	};
}));

test('a player buys from an open shop pin and the sheet updates', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await signedIn(page.context());
	const server = await fakeServer(page, false, true);
	await seed(page);
	await page.goto(campaignUrl('map'));
	await findPlace(page, "Pyro's Pawn");
	await page.getByLabel('Selected place').getByRole('button', { name: '[ SHOP ]' }).click();
	const shop = page.getByRole('dialog', { name: "Pyro's Pawn" });
	await expect(shop.getByText('OPEN', { exact: true })).toBeVisible();
	await expect(shop).toContainText('100 eb');
	await expect(shop).toContainText('2 LEFT');
	await shop.getByRole('button', { name: 'Buy Heavy Pistol' }).click();
	await expect(shop.getByRole('status')).toHaveText('Bought Heavy Pistol. Rook has 150 eb left.');
	await expect(shop).toContainText('1 LEFT');
	const sheet = await onDevice(page);
	expect(sheet.eb).toBe(150);
	expect(sheet.gear?.map((g) => g.name)).toEqual(['Heavy Pistol']);
	expect(server.stock[0].quantity).toBe(1);
});

test('a closed shop shows its stock but cannot sell', async ({ page }) => {
	await signedIn(page.context());
	await fakeServer(page, false, false);
	await seed(page);
	await page.goto(campaignUrl('map'));
	await findPlace(page, "Pyro's Pawn");
	await page.getByLabel('Selected place').getByRole('button', { name: '[ SHOP ]' }).click();
	const shop = page.getByRole('dialog', { name: "Pyro's Pawn" });
	await expect(shop.locator('.sign')).toHaveText('CLOSED');
	await expect(shop.getByRole('button', { name: 'Buy Heavy Pistol' })).toBeDisabled();
});

test('the GM opens the shop and adds stock', async ({ page }) => {
	await signedIn(page.context(), 'gm');
	const server = await fakeServer(page, true, false);
	await page.goto(campaignUrl('map'));
	await findPlace(page, "Pyro's Pawn");
	await page.getByLabel('Selected place').getByRole('button', { name: '[ SHOP ]' }).click();
	const shop = page.getByRole('dialog', { name: "Pyro's Pawn" });
	await shop.getByRole('button', { name: 'OPEN THE SHOP' }).click();
	await expect(shop.getByRole('status')).toHaveText('The shop is OPEN.');
	await shop.getByLabel('STARTS FROM').selectOption({ label: 'Kevlar' });
	await shop.getByLabel('COVERS').selectOption('head');
	await shop.getByLabel('PRICE (eb)', { exact: true }).fill('50');
	await shop.getByLabel('QUANTITY', { exact: true }).fill('3');
	await shop.getByRole('button', { name: 'ADD STOCK' }).click();
	await expect(shop.getByRole('status')).toHaveText('Added to the stock.');
	expect(server.writes).toEqual([
		{ shop_open: true },
		{ campaign_id: campaignId, pin_id: 'pawn', name: 'Kevlar', price: 50, quantity: 3,
			item: { kind: 'armor', name: 'Kevlar', sp: 7, penalty: 0, armorType: 'kevlar', location: 'head' } }
	]);
	await expect(shop).toContainText('Kevlar');
});
