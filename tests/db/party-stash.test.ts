import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

// #76: the party stash. Members read; every change goes through a function that
// writes the ledger too; the ledger can't be edited.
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

const sheet = (id: string, name: string, eb: number, gear: unknown[] = []) => JSON.stringify({ id, name, rulesetId: 'cyberpunk-red',
	stats: {}, skills: {}, extra: { eb, gear } });
const gun = { id: 'g1', kind: 'weapon', name: 'Militech Avenger', damage: '3d6', rof: 2, magazine: 8, ammo: 3 };
const vest = { id: 'a1', kind: 'armor', name: 'Kevlar', sp: 7, location: 'body', equipped: true };
const move = (user: string | null, amount: number, character = 'rook') =>
	as(user, `select public.stash_move_eb($1, $2, $3, 'job pay', '2045-03-08') as total`, [campaign, character, amount]);
const put = (user: string | null, gearId: string, character = 'rook') =>
	as(user, 'select public.stash_put_item($1, $2, $3) as id', [campaign, character, gearId]);
const take = (user: string | null, id: unknown, character = 'vex') =>
	as(user, 'select public.stash_take_item($1, $2, $3)', [campaign, character, id]);
const loot = (user: string | null, name: string, quantity = 1) =>
	as(user, 'select public.stash_add_loot($1, $2, $3) as id', [campaign, name, quantity]);
const ledger = () => as(GM, 'select actor_name, character_name, action, amount, item_name, note from public.party_ledger order by id');
const extra = async (user: string, id: string) =>
	(await as(user, 'select data, updated_at from public.characters where id = $1', [id])).rows[0] as
		{ data: { extra: { eb: number; gear: Record<string, unknown>[]; upkeep?: { log: unknown[] } } }; updated_at: number };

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
	await as(PLAYER, `select public.save_character($1::uuid, 'rook', $2::jsonb, 1000::bigint)`, [PLAYER, sheet('rook', 'Rook', 1000, [gun, vest])]);
	await as(PLAYER, `select public.set_character_campaign('rook', $1)`, [campaign]);
	await as(OTHER, `select public.save_character($1::uuid, 'vex', $2::jsonb, 1000::bigint)`, [OTHER, sheet('vex', 'Vex', 0)]);
	await as(OTHER, `select public.set_character_campaign('vex', $1)`, [campaign]);
	await as(RIVAL, `select public.save_character($1::uuid, 'spy', $2::jsonb, 1000::bigint)`, [RIVAL, sheet('spy', 'Spy', 5000)]);
});
afterAll(() => db.close());

it('publishes the ledger to Realtime', async () => {
	expect((await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'party_%'`)).rows)
		.toEqual([{ tablename: 'party_ledger' }]);
});

it('moves eb between a sheet and the stash in one step, and logs it on both', async () => {
	const before = await extra(PLAYER, 'rook');
	expect((await move(PLAYER, 600)).rows).toEqual([{ total: 600 }]);
	const after = await extra(PLAYER, 'rook');
	expect(after.data.extra.eb).toBe(400);
	expect(Number(after.updated_at)).toBeGreaterThan(Number(before.updated_at));
	expect(after.data.extra.upkeep?.log).toEqual([{ date: '2045-03-08', amount: -600, note: 'To party stash' }]);
	expect((await move(OTHER, -200, 'vex')).rows).toEqual([{ total: 400 }]);
	expect((await extra(OTHER, 'vex')).data.extra.eb).toBe(200);
	expect((await ledger()).rows).toEqual([
		{ actor_name: 'Kai', character_name: 'Rook', action: 'put_eb', amount: 600, item_name: null, note: 'job pay' },
		{ actor_name: 'Player', character_name: 'Vex', action: 'take_eb', amount: -200, item_name: null, note: 'job pay' }
	]);
});

it('refuses moves the stash or the sheet cannot cover, changing neither', async () => {
	expect((await move(PLAYER, -401)).error).toBe('P0001');
	expect((await move(PLAYER, 401)).error).toBe('P0005');
	expect((await move(PLAYER, 0)).error).toBe('22023');
	expect((await extra(PLAYER, 'rook')).data.extra.eb).toBe(400);
	expect((await as(OTHER, 'select eb from public.party_stash')).rows).toEqual([{ eb: 400 }]);
});

it("only moves the caller's own character, in this campaign", async () => {
	expect((await move(PLAYER, -10, 'vex')).error).toBe('42501'); // someone else's sheet
	expect((await move(RIVAL, 100, 'spy')).error).toBe('42501'); // not a member
	expect((await move(null, 100)).error).toBe('42501');
	await as(OTHER, `select public.set_character_campaign('vex', null)`);
	expect((await move(OTHER, -10, 'vex')).error).toBe('42501'); // left the campaign
	await as(OTHER, `select public.set_character_campaign('vex', $1)`, [campaign]);
});

it('keeps outsiders out and blocks direct writes; the ledger is append-only, GM included', async () => {
	expect((await loot(RIVAL, 'Flare')).error).toBe('42501');
	expect((await as(RIVAL, 'select * from public.party_stash')).rows).toEqual([]);
	expect((await as(RIVAL, 'select * from public.party_ledger')).rows).toEqual([]);
	for (const user of [GM, PLAYER]) {
		expect((await as(user, `update public.party_stash set eb = 999999`)).error).toBe('42501');
		expect((await as(user, `insert into public.party_stash_items (campaign_id, name, item) values ($1, 'x', '{}')`, [campaign])).error).toBe('42501');
		expect((await as(user, `delete from public.party_ledger`)).error).toBe('42501');
		expect((await as(user, `update public.party_ledger set note = 'edited'`)).error).toBe('42501');
		expect((await as(user, `select public.stash_actor($1)`, [campaign])).error).toBe('42501');
		expect((await as(user, `select public.stash_sheet($1, 'rook')`, [campaign])).error).toBe('42501');
	}
});

it('moves an item from one sheet to another through the stash, whole and taken once', async () => {
	const id = (await put(PLAYER, 'g1')).rows[0].id;
	expect((await extra(PLAYER, 'rook')).data.extra.gear.map((g) => g.id)).toEqual(['a1']);
	expect((await put(PLAYER, 'g1')).error).toBe('P0002'); // already gone from the sheet
	expect((await as(OTHER, 'select name, item from public.party_stash_items')).rows)
		.toEqual([{ name: 'Militech Avenger', item: { kind: 'weapon', name: 'Militech Avenger', damage: '3d6', rof: 2, magazine: 8, ammo: 3 } }]);
	expect((await take(OTHER, id)).error).toBeNull();
	expect((await take(PLAYER, id, 'rook')).error).toBe('P0002');
	const got = (await extra(OTHER, 'vex')).data.extra.gear;
	expect(got).toHaveLength(1);
	expect(got[0]).toMatchObject({ kind: 'weapon', name: 'Militech Avenger', ammo: 3 });
	expect(got[0].id).not.toBe('g1');
	const lines = (await ledger()).rows.slice(-2);
	expect(lines.map((l) => [l.character_name, l.action, l.item_name])).toEqual([
		['Rook', 'put_item', 'Militech Avenger'], ['Vex', 'take_item', 'Militech Avenger']
	]);
});

it('arrives as unworn armor, and refuses items a sheet could not load', async () => {
	const id = (await put(PLAYER, 'a1')).rows[0].id;
	await take(OTHER, id);
	expect((await extra(OTHER, 'vex')).data.extra.gear.at(-1)).toMatchObject({ kind: 'armor', name: 'Kevlar', equipped: false });
	// A broken item on a sheet can't get into the stash, so it can't be destroyed by a take.
	await as(PLAYER, `select public.save_character($1::uuid, 'rook', $2::jsonb, 2000000000000::bigint)`,
		[PLAYER, sheet('rook', 'Rook', 400, [{ id: 'b1', name: 'Broken' }, { id: 'd1', kind: 'item', name: 'Deck', cyberdeck: {} }])]);
	expect((await put(PLAYER, 'b1')).error).toBe('22023');
	expect((await put(PLAYER, 'd1')).error).toBe('22023');
	expect((await extra(PLAYER, 'rook')).data.extra.gear).toHaveLength(2);
});

it('builds loot on the server, with no character', async () => {
	expect((await loot(OTHER, '  ')).error).toBe('22023');
	expect((await loot(OTHER, 'Chip', 0)).error).toBe('22023');
	await loot(OTHER, 'Corp ID card', 2);
	expect((await as(OTHER, `select item from public.party_stash_items where name = 'Corp ID card'`)).rows)
		.toEqual([{ item: { kind: 'item', name: 'Corp ID card', quantity: 2 } }]);
	expect((await ledger()).rows.at(-1)).toMatchObject({ action: 'add_loot', character_name: null, item_name: 'Corp ID card' });
});

it('lets only the GM remove items and correct eb, with a reason', async () => {
	const id = (await as(GM, 'select id from public.party_stash_items limit 1')).rows[0].id;
	expect((await as(PLAYER, 'select public.stash_remove_item($1, $2)', [campaign, id])).error).toBe('42501');
	expect((await as(PLAYER, `select public.stash_correct_eb($1, 0, 'mine now')`, [campaign])).error).toBe('42501');
	expect((await as(GM, `select public.stash_correct_eb($1, 1000, '  ')`, [campaign])).error).toBe('22023');
	expect((await as(GM, `select public.stash_correct_eb($1, 1000, 'fence paid out') as total`, [campaign])).rows).toEqual([{ total: 1000 }]);
	expect((await as(GM, `select public.stash_remove_item($1, $2, 'sold')`, [campaign, id])).error).toBeNull();
	expect((await ledger()).rows.slice(-2).map((l) => [l.action, l.amount, l.note])).toEqual([
		['correct_eb', 600, 'fence paid out'], ['remove_item', null, 'sold']
	]);
});

it('does a move sent again under the same op id only once, and keeps op ids private', async () => {
	const op = crypto.randomUUID();
	const send = (user: string, character: string) =>
		as(user, `select public.stash_move_eb($1, $2, 100, 'retry', '2045-03-08', $3) as total`, [campaign, character, op]);
	const before = (await ledger()).rows.length;
	expect((await send(PLAYER, 'rook')).rows).toEqual([{ total: 1100 }]);
	// The reply was lost and the device tries again: same answer, nothing moved twice.
	expect((await send(PLAYER, 'rook')).rows).toEqual([{ total: 1100 }]);
	expect((await extra(PLAYER, 'rook')).data.extra.eb).toBe(300);
	expect((await ledger()).rows.length).toBe(before + 1);
	// Someone else's op id is not theirs to replay.
	expect((await send(OTHER, 'vex')).error).toBe('23505');
	expect((await as(PLAYER, 'select op from public.party_ledger')).error).toBe('42501');
});

it("keeps worn-down armor's damage through the stash, within its SP", async () => {
	const worn = { id: 'w1', kind: 'armor', name: 'Vest', sp: 11, location: 'body', equipped: true, currentSp: { body: 4 } };
	const impossible = { ...worn, id: 'w2', currentSp: { body: 12 } };
	await as(PLAYER, `select public.save_character($1::uuid, 'rook', $2::jsonb, 3000000000000::bigint)`,
		[PLAYER, sheet('rook', 'Rook', 300, [worn, impossible])]);
	expect((await put(PLAYER, 'w2')).error).toBe('22023');
	const id = (await put(PLAYER, 'w1')).rows[0].id;
	await take(OTHER, id);
	expect((await extra(OTHER, 'vex')).data.extra.gear.at(-1)).toMatchObject({ name: 'Vest', equipped: false, currentSp: { body: 4 } });
});
