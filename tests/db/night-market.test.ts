import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

// #77: the Night Market. Shop stock follows pin visibility; buying is one
// function that trusts nothing from the device.
const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const db = new PGlite();
let campaign = '';

async function as(user: string | null, sql: string, params: unknown[] = []) {
	await db.exec(`begin; set local role ${user ? 'authenticated' : 'anon'}; select set_config('test.uid', '${user ?? ''}', true);`);
	try {
		const result = await db.query<Record<string, unknown>>(sql, params);
		await db.exec('commit');
		return { rows: result.rows, error: null as string | null };
	} catch (error) {
		await db.exec('rollback');
		return { rows: [], error: (error as { code?: string }).code ?? String(error) };
	}
}

let shop = '';
let hidden = '';
let bar = '';

const sheet = (eb: number) => JSON.stringify({ id: 'rook', name: 'Rook', rulesetId: 'cyberpunk-red', stats: {}, skills: {},
	extra: { eb, gear: [], upkeep: { costs: [], paidUntil: null, log: [] } } });
const stock = (user: string | null, pin: string, item: unknown, price = 100, quantity: number | null = 2) =>
	as(user, 'insert into public.shop_stock (campaign_id, pin_id, name, price, quantity, item) values ($1,$2,$3,$4,$5,$6::jsonb) returning id',
		[campaign, pin, (item as { name?: string }).name ?? 'x', price, quantity, JSON.stringify(item)]);
const buy = (user: string | null, id: unknown, character = 'rook') =>
	as(user, `select public.buy_from_shop($1, $2, '2045-03-08') as stamp`, [id, character]);
const rookNow = async () => (await as(PLAYER, `select data, updated_at from public.characters where id = 'rook'`)).rows[0] as
	{ data: { extra: { eb: number; gear: Record<string, unknown>[]; upkeep: { log: unknown[] } } }; updated_at: number };
const pistol = { kind: 'weapon', name: 'Heavy Pistol', weaponType: 'heavy-pistol', skill: 'handgun', damage: '3d6', rof: 2, magazine: 8 };

beforeAll(async () => {
	await db.exec(`
		create role anon; create role authenticated;
		create schema auth; grant usage on schema auth, public to anon, authenticated;
		create table auth.users (id uuid primary key, email text, created_at timestamptz default now());
		create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
		create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
		grant execute on all functions in schema auth to anon, authenticated;
		insert into auth.users (id,email) values
			('${GM}','gm@example.com'), ('${PLAYER}','player@example.com'),
			('${OTHER}','other@example.com'), ('${RIVAL}','rival@example.com');
		create schema storage; grant usage on schema storage to anon, authenticated;
		create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
		create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, unique(bucket_id,name));
		alter table storage.objects enable row level security;
		grant select,insert,update,delete on storage.objects to anon, authenticated;
	`);
	await db.exec('create publication supabase_realtime;');
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms(email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	const code = (await as(GM, 'select code from public.campaign_invites where campaign_id = $1', [campaign])).rows[0].code;
	await as(PLAYER, 'select public.join_campaign($1)', [code]);
	await as(PLAYER, `select public.set_campaign_display_name($1, 'Kai')`, [campaign]);
	await as(OTHER, 'select public.join_campaign($1)', [code]);
	await as(RIVAL, `select public.create_campaign('Rival')`);
	const pin = async (label: string, category: string, visible: boolean) =>
		(await as(GM, `insert into public.map_pins (campaign_id, x, y, label, visible, category) values ($1, 10, 10, $2, $3, $4) returning id`,
			[campaign, label, visible, category])).rows[0].id as string;
	shop = await pin("Pyro's Pawn", 'shop', true);
	hidden = await pin('Back-room Dealer', 'shop', false);
	bar = await pin('Afterlife-ish', 'bar', true);
	await as(PLAYER, `select public.save_character($1::uuid, 'rook', $2::jsonb, 1000::bigint)`, [PLAYER, sheet(250)]);
	await as(PLAYER, 'select public.set_character_campaign($1, $2)', ['rook', campaign]);
});
afterAll(() => db.close());

it('lets only the GM stock a shop pin of their campaign, with items a sheet can load', async () => {
	expect((await stock(PLAYER, shop, pistol)).error).toBe('42501');
	expect((await stock(GM, bar, pistol)).error).toBe('42501');
	expect((await stock(GM, shop, { ...pistol, id: 'x' })).error).toBe('23514');
	expect((await stock(GM, shop, { kind: 'item', name: 'deck', cyberdeck: {} })).error).toBe('23514');
	expect((await stock(GM, shop, { kind: 'armor', name: 'Bad', sp: 99, location: 'body' })).error).toBe('23514');
	expect((await stock(GM, shop, pistol)).error).toBeNull();
	expect((await stock(GM, hidden, { kind: 'item', name: 'Black-market chip' })).error).toBeNull();
	expect((await as(PLAYER, `update public.shop_stock set price = 0`)).rows).toEqual([]);
	expect((await as(PLAYER, `update public.shop_stock set price = 0 returning id`)).rows).toEqual([]);
	expect((await as(GM, `select price from public.shop_stock where name = 'Heavy Pistol'`)).rows).toEqual([{ price: 100 }]);
});

it('hides the stock of hidden shops from players and outsiders', async () => {
	expect((await as(PLAYER, 'select name from public.shop_stock')).rows).toEqual([{ name: 'Heavy Pistol' }]);
	expect((await as(RIVAL, 'select name from public.shop_stock')).rows).toEqual([]);
	expect((await as(GM, 'select count(*)::int as n from public.shop_stock')).rows).toEqual([{ n: 2 }]);
	const secret = (await as(GM, `select id from public.shop_stock where pin_id = $1`, [hidden])).rows[0].id;
	await as(GM, 'update public.map_pins set shop_open = true where id = $1', [hidden]);
	expect((await buy(PLAYER, secret)).error).toBe('P0002');
});

it('refuses to sell while closed', async () => {
	const id = (await as(PLAYER, `select id from public.shop_stock where name = 'Heavy Pistol'`)).rows[0].id;
	expect((await buy(PLAYER, id)).error).toBe('P0003');
	expect((await as(PLAYER, 'update public.map_pins set shop_open = true where id = $1 returning id', [shop])).rows).toEqual([]);
});

it('sells at the shop price: cash, gear, money log, stock and ledger change together', async () => {
	await as(GM, 'update public.map_pins set shop_open = true where id = $1', [shop]);
	const id = (await as(PLAYER, `select id from public.shop_stock where name = 'Heavy Pistol'`)).rows[0].id;
	const before = await rookNow();
	const sold = await buy(PLAYER, id);
	expect(sold.error).toBeNull();
	const after = await rookNow();
	expect(Number(sold.rows[0].stamp)).toBe(Number(after.updated_at));
	expect(Number(after.updated_at)).toBeGreaterThan(Number(before.updated_at));
	expect(after.data.extra.eb).toBe(150);
	expect(after.data.extra.gear).toHaveLength(1);
	expect(after.data.extra.gear[0]).toMatchObject(pistol);
	expect(typeof after.data.extra.gear[0].id).toBe('string');
	expect(after.data.extra.upkeep.log).toEqual([{ date: '2045-03-08', amount: -100, note: 'Bought Heavy Pistol' }]);
	expect((await as(PLAYER, `select quantity from public.shop_stock where id = $1`, [id])).rows).toEqual([{ quantity: 1 }]);
	expect((await as(PLAYER, `select actor_name, character_name, action, amount, item_name, note from public.party_ledger`)).rows).toEqual([
		{ actor_name: 'Kai', character_name: 'Rook', action: 'buy', amount: -100, item_name: 'Heavy Pistol', note: "at Pyro's Pawn" }
	]);
	expect((await as(PLAYER, `select count(*)::int as n from public.character_versions`)).rows).toEqual([{ n: 1 }]);
});

it('refuses without enough eb, when sold out, and for someone else\'s or an outsider\'s character', async () => {
	const id = (await as(PLAYER, `select id from public.shop_stock where name = 'Heavy Pistol'`)).rows[0].id;
	await as(GM, `update public.shop_stock set price = 151 where id = $1`, [id]);
	expect((await buy(PLAYER, id)).error).toBe('P0001');
	await as(GM, `update public.shop_stock set price = 10, quantity = 0 where id = $1`, [id]);
	expect((await buy(PLAYER, id)).error).toBe('P0004');
	await as(GM, `update public.shop_stock set quantity = null where id = $1`, [id]);
	expect((await buy(OTHER, id)).error).toBe('42501');
	expect((await buy(RIVAL, id)).error).toBe('42501');
	expect((await buy(null, id)).error).toBe('42501');
	expect((await buy(PLAYER, id, 'nobody')).error).toBe('42501');
	expect((await buy(PLAYER, id)).error).toBeNull();
	expect((await rookNow()).data.extra.eb).toBe(140);
	expect((await as(PLAYER, `select quantity from public.shop_stock where id = $1`, [id])).rows).toEqual([{ quantity: null }]);
});

it('buys once when the same purchase is sent again after a lost reply', async () => {
	const id = (await as(PLAYER, `select id from public.shop_stock where name = 'Heavy Pistol'`)).rows[0].id;
	const op = crypto.randomUUID();
	const again = () => as(PLAYER, `select public.buy_from_shop($1, 'rook', '2045-03-08', $2) as stamp`, [id, op]);
	const first = await again();
	expect(first.error).toBeNull();
	expect(Number((await again()).rows[0].stamp)).toBe(Number(first.rows[0].stamp));
	expect((await rookNow()).data.extra.eb).toBe(130);
});

it('answers is_shop_pin only for the GM, so hidden pins cannot be probed', async () => {
	expect((await as(PLAYER, 'select public.is_shop_pin($1, $2) as yes', [hidden, campaign])).rows).toEqual([{ yes: false }]);
	expect((await as(GM, 'select public.is_shop_pin($1, $2) as yes', [hidden, campaign])).rows).toEqual([{ yes: true }]);
});

it('takes a character out of a campaign it no longer plays in', async () => {
	const id = (await as(PLAYER, `select id from public.shop_stock where name = 'Heavy Pistol'`)).rows[0].id;
	await as(PLAYER, 'select public.set_character_campaign($1, null)', ['rook']);
	expect((await buy(PLAYER, id)).error).toBe('42501');
});
