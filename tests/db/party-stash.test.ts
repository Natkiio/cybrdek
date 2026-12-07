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

const move = (user: string | null, amount: number, who = 'Rook') =>
	as(user, 'select public.stash_move_eb($1, $2, $3, $4) as total', [campaign, amount, who, 'job pay']);
const put = (user: string | null, item: unknown, who: string | null = 'Rook') =>
	as(user, 'select public.stash_put_item($1, $2::jsonb, $3) as id', [campaign, JSON.stringify(item), who]);
const take = (user: string | null, id: unknown) =>
	as(user, 'select public.stash_take_item($1, $2, $3) as item', [campaign, id, 'Rook']);
const ledger = () => as(GM, 'select actor_name, character_name, action, amount, item_name, note from public.party_ledger order by id');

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
});
afterAll(() => db.close());

it('publishes the ledger to Realtime', async () => {
	expect((await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'party_%'`)).rows)
		.toEqual([{ tablename: 'party_ledger' }]);
});

it('moves eb in and out, never below zero, and logs each move', async () => {
	expect((await move(PLAYER, 500)).rows).toEqual([{ total: 500 }]);
	expect((await move(OTHER, -200, 'Vex')).rows).toEqual([{ total: 300 }]);
	expect((await move(PLAYER, -301)).error).toBe('P0001');
	expect((await move(PLAYER, 0)).error).toBe('22023');
	expect((await as(OTHER, 'select eb from public.party_stash')).rows).toEqual([{ eb: 300 }]);
	expect((await ledger()).rows).toEqual([
		{ actor_name: 'Kai', character_name: 'Rook', action: 'put_eb', amount: 500, item_name: null, note: 'job pay' },
		{ actor_name: 'Player', character_name: 'Vex', action: 'take_eb', amount: -200, item_name: null, note: 'job pay' }
	]);
});

it('keeps outsiders and signed-out visitors out', async () => {
	for (const user of [RIVAL, null]) {
		expect((await move(user, 100)).error).toBe('42501');
		expect((await put(user, { kind: 'item', name: 'Flare' })).error).toBe('42501');
	}
	expect((await as(RIVAL, 'select * from public.party_stash')).rows).toEqual([]);
	expect((await as(RIVAL, 'select * from public.party_ledger')).rows).toEqual([]);
	expect((await as(RIVAL, 'select * from public.party_stash_items')).rows).toEqual([]);
});

it('blocks direct writes; the ledger is append-only for everyone, the GM included', async () => {
	for (const user of [GM, PLAYER]) {
		expect((await as(user, `update public.party_stash set eb = 999999`)).error).toBe('42501');
		expect((await as(user, `insert into public.party_stash_items (campaign_id, name, item) values ($1, 'x', '{}')`, [campaign])).error).toBe('42501');
		expect((await as(user, `delete from public.party_ledger`)).error).toBe('42501');
		expect((await as(user, `update public.party_ledger set note = 'edited'`)).error).toBe('42501');
		expect((await as(user, `select public.stash_actor($1)`, [campaign])).error).toBe('42501');
	}
});

it('lets an item be taken once, returning it whole', async () => {
	const gun = { id: 'g1', kind: 'weapon', name: 'Militech Avenger', damage: '3d6', rof: 2, magazine: 8, ammo: 3 };
	const id = (await put(PLAYER, gun)).rows[0].id;
	expect((await as(OTHER, 'select name from public.party_stash_items')).rows).toEqual([{ name: 'Militech Avenger' }]);
	expect((await take(OTHER, id)).rows).toEqual([{ item: gun }]);
	expect((await take(PLAYER, id)).error).toBe('P0002');
	expect((await put(PLAYER, { kind: 'item', name: '  ' })).error).toBe('22023');
	expect((await put(PLAYER, 'not an object')).error).toBe('22023');
	const lines = (await ledger()).rows.slice(-2);
	expect(lines.map((l) => [l.action, l.item_name])).toEqual([['put_item', 'Militech Avenger'], ['take_item', 'Militech Avenger']]);
});

it('logs loot added without a character', async () => {
	await put(OTHER, { kind: 'item', name: 'Corp ID card', quantity: 2 }, null);
	expect((await ledger()).rows.at(-1)).toMatchObject({ action: 'add_loot', character_name: null, item_name: 'Corp ID card' });
});

it('lets only the GM remove items and correct eb, with a reason', async () => {
	const id = (await as(GM, 'select id from public.party_stash_items limit 1')).rows[0].id;
	expect((await as(PLAYER, 'select public.stash_remove_item($1, $2)', [campaign, id])).error).toBe('42501');
	expect((await as(PLAYER, `select public.stash_correct_eb($1, 0, 'mine now')`, [campaign])).error).toBe('42501');
	expect((await as(GM, `select public.stash_correct_eb($1, 1000, '  ')`, [campaign])).error).toBe('22023');
	expect((await as(GM, `select public.stash_correct_eb($1, 1000, 'fence paid out') as total`, [campaign])).rows).toEqual([{ total: 1000 }]);
	expect((await as(GM, `select public.stash_remove_item($1, $2, 'sold')`, [campaign, id])).error).toBeNull();
	expect((await as(GM, 'select count(*)::int as n from public.party_stash_items')).rows).toEqual([{ n: 0 }]);
	expect((await ledger()).rows.slice(-2).map((l) => [l.action, l.amount, l.note])).toEqual([
		['correct_eb', 700, 'fence paid out'], ['remove_item', null, 'sold']
	]);
});
