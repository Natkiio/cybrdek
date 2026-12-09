// The battle table (#177), on real Postgres (PGlite) with our real migrations:
// who sees scenes and tokens, who may move what, and two live moves colliding.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003'; // another player at the table
const RIVAL = '10000000-0000-4000-8000-000000000004'; // GM of a different campaign

const db = new PGlite();
let campaign = '';
let rivalGame = '';
let map = '';
let scene = '';

async function as(user: string | null, sql: string, params: unknown[] = []) {
	await db.exec(`begin; set local role ${user ? 'authenticated' : 'anon'};
		select set_config('test.uid', '${user ?? ''}', true);`);
	try {
		const { rows } = await db.query<Record<string, unknown>>(sql, params);
		await db.exec('commit');
		return { rows, error: null as string | null };
	} catch (e) {
		await db.exec('rollback');
		return { rows: [], error: (e as { code?: string }).code ?? String(e) };
	}
}

const token = (user: string, fields: Record<string, unknown>) => {
	const row = { scene_id: scene, campaign_id: campaign, label: 'Ganger', x: 35, y: 35, ...fields };
	const keys = Object.keys(row);
	return as(user, `insert into public.vtt_tokens (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id, revision`,
		Object.values(row));
};
const move = (user: string | null, id: unknown, x: number, y: number, seen: unknown) =>
	as(user, 'select public.vtt_move_token($1, $2, $3, $4) as revision', [id, x, y, seen]);
const labels = async (user: string) =>
	(await as(user, 'select label from public.vtt_tokens order by label')).rows.map((r) => r.label);

beforeAll(async () => {
	await db.exec(`
		create role anon; create role authenticated;
		create schema auth; grant usage on schema auth, public to anon, authenticated;
		create table auth.users (id uuid primary key, email text, created_at timestamptz default now());
		create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
		create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
		grant execute on all functions in schema auth to anon, authenticated;
		insert into auth.users (id, email) values
			('${GM}', 'gm@example.com'), ('${PLAYER}', 'player@example.com'),
			('${OTHER}', 'other@example.com'), ('${RIVAL}', 'rival@example.com');
		create schema storage; grant usage on schema storage to anon, authenticated;
		create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
		create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, unique(bucket_id, name));
		alter table storage.objects enable row level security;
		grant select, insert, update, delete on storage.objects to anon, authenticated;
		create publication supabase_realtime;
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms (email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	const code = (await as(GM, 'select code from public.campaign_invites where campaign_id = $1', [campaign])).rows[0].code;
	await as(PLAYER, 'select public.join_campaign($1)', [code]);
	await as(OTHER, 'select public.join_campaign($1)', [code]);
	rivalGame = (await as(RIVAL, `select public.create_campaign('Rival') as id`)).rows[0].id as string;
	map = (await as(GM, `insert into public.campaign_maps (campaign_id, name, width, height) values ($1, 'Warehouse', 1400, 700) returning id`,
		[campaign])).rows[0].id as string;
	await as(PLAYER, `select public.save_character($1::uuid, 'rook', $2::jsonb, 1000::bigint)`,
		[PLAYER, JSON.stringify({ id: 'rook', name: 'Rook', rulesetId: 'cyberpunk-red', stats: {}, skills: {}, extra: {} })]);
	await as(PLAYER, `select public.set_character_campaign('rook', $1)`, [campaign]);
});
afterAll(() => db.close());

it('publishes only the per-campaign signal to Realtime, never the token rows', async () => {
	const { rows } = await db.query<{ tablename: string }>(
		`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'vtt_%' order by 1`);
	expect(rows.map((r) => r.tablename)).toEqual(['vtt_table_signals']);
	// Realtime sends DELETEs without RLS, with only the replica identity (the
	// primary key): that must be an opaque id, never the campaign's.
	const key = await db.query<{ attname: string }>(`select a.attname from pg_index i
		join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
		where i.indrelid = 'public.vtt_table_signals'::regclass and i.indisprimary`);
	expect(key.rows.map((r) => r.attname)).toEqual(['id']);
	const identity = await db.query<{ relreplident: string }>(
		`select relreplident from pg_class where oid = 'public.vtt_table_signals'::regclass`);
	expect(identity.rows[0].relreplident).toBe('d'); // default: the primary key only
});

it('lets only the GM make scenes, on their own maps, and put one on the table', async () => {
	const insert = (user: string, mapId: string, game = campaign) =>
		as(user, `insert into public.vtt_scenes (campaign_id, map_id, name, grid_size) values ($1, $2, 'Shootout', 70) returning id`, [game, mapId]);
	expect((await insert(PLAYER, map)).error).toBe('42501');
	const rivalMap = (await as(RIVAL, `insert into public.campaign_maps (campaign_id, name, width, height) values ($1, 'Theirs', 100, 100) returning id`,
		[rivalGame])).rows[0].id;
	expect((await insert(GM, rivalMap as string)).error).toBe('23514');
	scene = (await insert(GM, map)).rows[0].id as string;
	expect((await as(GM, 'update public.vtt_scenes set grid_size = 0 where id = $1', [scene])).error).toBe('23514');
	expect((await as(PLAYER, 'select public.vtt_set_active_scene($1, $2)', [campaign, scene])).error).toBe('42501');
	expect((await as(GM, 'select public.vtt_set_active_scene($1, $2)', [rivalGame, scene])).error).toBe('42501');
	expect((await as(GM, 'select public.vtt_set_active_scene($1, $2)', [campaign, scene])).error).toBeNull();
	expect((await as(PLAYER, 'select name, active from public.vtt_scenes')).rows).toEqual([{ name: 'Shootout', active: true }]);
	expect((await as(RIVAL, 'select id from public.vtt_scenes')).rows).toEqual([]);
	expect((await as(null, 'select id from public.vtt_scenes')).error).toBe('42501');
});

it('places tokens only for the GM, for real players and their own characters, on the map', async () => {
	expect((await token(PLAYER, { label: 'Me' })).error).toBe('42501');
	expect((await token(GM, { label: 'Lost', x: 1500 })).error).toBe('23514'); // the map is 1400 wide
	expect((await token(GM, { label: 'Spy', owner_id: RIVAL })).error).toBe('23514');
	expect((await token(GM, { label: 'Wrong', owner_id: OTHER, character_id: 'rook' })).error).toBe('23514');
	expect((await token(GM, { label: 'Rook', owner_id: PLAYER, character_id: 'rook', color: 'white' })).error).toBeNull();
	expect((await token(GM, { label: 'Sniper', hidden: true, x: 700 })).error).toBeNull();
	expect((await token(GM, { label: 'Ganger' })).error).toBeNull();
});

it('hides hidden tokens from players in the database, not just on screen', async () => {
	expect(await labels(GM)).toEqual(['Ganger', 'Rook', 'Sniper']);
	expect(await labels(PLAYER)).toEqual(['Ganger', 'Rook']);
	expect(await labels(RIVAL)).toEqual([]);
});

it('lets a player move only their own token, and the GM any token', async () => {
	const rows = (await as(GM, 'select id, label, revision from public.vtt_tokens')).rows;
	const id = (label: string) => rows.find((r) => r.label === label)!.id;
	const rev = (label: string) => rows.find((r) => r.label === label)!.revision;
	expect((await move(OTHER, id('Rook'), 105, 35, rev('Rook'))).error).toBe('42501');
	expect((await move(PLAYER, id('Ganger'), 105, 35, rev('Ganger'))).error).toBe('42501');
	expect((await move(PLAYER, id('Sniper'), 105, 35, rev('Sniper'))).error).toBe('42501');
	expect((await move(RIVAL, id('Rook'), 105, 35, rev('Rook'))).error).toBe('42501');
	expect((await move(PLAYER, id('Rook'), 105, 35, rev('Rook'))).rows).toEqual([{ revision: 2 }]);
	expect((await move(GM, id('Ganger'), 175, 105, rev('Ganger'))).rows).toEqual([{ revision: 2 }]);
	expect((await move(PLAYER, id('Rook'), 9000, 35, 2)).error).toBe('23514'); // off the map
	// Players can't edit tokens directly, not even their own, and nobody writes x/y around the revision check.
	expect((await as(PLAYER, `update public.vtt_tokens set label = 'Hero' where label = 'Rook' returning id`)).rows).toEqual([]);
	expect((await as(GM, `update public.vtt_tokens set x = 0 where label = 'Rook'`)).error).toBe('42501');
});

it('refuses a move made from a stale view, so two live moves never overwrite silently', async () => {
	const rook = (await as(GM, `select id, revision from public.vtt_tokens where label = 'Rook'`)).rows[0];
	expect((await move(GM, rook.id, 245, 35, rook.revision)).error).toBeNull(); // the GM nudges Rook
	expect((await move(PLAYER, rook.id, 315, 35, rook.revision)).error).toBe('P0010'); // the player saw the old spot
	expect((await as(PLAYER, `select x from public.vtt_tokens where label = 'Rook'`)).rows).toEqual([{ x: 245 }]);
});

it('stops a player moving their token once the scene leaves the table or the GM hides it', async () => {
	const rook = async () => (await as(GM, `select id, revision from public.vtt_tokens where label = 'Rook'`)).rows[0];
	await as(GM, 'select public.vtt_set_active_scene($1, null)', [campaign]);
	let r = await rook();
	expect((await move(PLAYER, r.id, 35, 35, r.revision)).error).toBe('42501');
	await as(GM, 'select public.vtt_set_active_scene($1, $2)', [campaign, scene]);
	await as(GM, `update public.vtt_tokens set hidden = true where label = 'Rook'`);
	r = await rook();
	expect((await move(PLAYER, r.id, 35, 35, r.revision)).error).toBe('42501');
	await as(GM, `update public.vtt_tokens set hidden = false where label = 'Rook'`);
});

it('ticks the campaign signal when a token is hidden or deleted, without saying which', async () => {
	const tick = async (user: string) =>
		(await as(user, 'select revision from public.vtt_table_signals where campaign_id = $1', [campaign])).rows[0]?.revision as number | undefined;
	const before = await tick(PLAYER);
	expect(before).toBeGreaterThan(0);
	await as(GM, `update public.vtt_tokens set hidden = true where label = 'Ganger'`);
	const hidden = await tick(PLAYER);
	expect(hidden).toBe(before! + 1);
	await as(GM, `delete from public.vtt_tokens where label = 'Ganger'`);
	expect(await tick(PLAYER)).toBe(hidden! + 1);
	expect(await tick(RIVAL)).toBeUndefined(); // other campaigns can't read it
	expect((await as(GM, 'update public.vtt_table_signals set revision = 0')).error).toBe('42501');
	expect((await as(GM, 'select * from public.vtt_table_signals')).rows[0]).not.toHaveProperty('token_id');
});

it("keeps a token usable after its character leaves the campaign", async () => {
	await as(PLAYER, 'select public.set_character_campaign($1, null)', ['rook']);
	const r = (await as(GM, `select id, revision from public.vtt_tokens where label = 'Rook'`)).rows[0];
	expect((await move(GM, r.id, 35, 35, r.revision)).error).toBeNull();
	expect((await as(GM, `update public.vtt_tokens set color = 'grey' where label = 'Rook'`)).error).toBeNull();
	expect((await as(GM, `delete from public.vtt_tokens where label = 'Rook' returning id`)).rows).toHaveLength(1);
});

it('deletes a scene with its tokens, and a map with its scenes', async () => {
	await as(GM, 'delete from public.campaign_maps where id = $1', [map]);
	expect((await as(GM, 'select count(*)::int as n from public.vtt_scenes')).rows).toEqual([{ n: 0 }]);
	expect((await as(GM, 'select count(*)::int as n from public.vtt_tokens')).rows).toEqual([{ n: 0 }]);
});

it('still lets a whole campaign be deleted with its battle table', async () => {
	const m = (await as(GM, `insert into public.campaign_maps (campaign_id, name, width, height) values ($1, 'Roof', 700, 700) returning id`,
		[campaign])).rows[0].id;
	const sc = (await as(GM, `insert into public.vtt_scenes (campaign_id, map_id, name, grid_size) values ($1, $2, 'Roof', 70) returning id`,
		[campaign, m])).rows[0].id;
	expect((await as(GM, `insert into public.vtt_tokens (scene_id, campaign_id, label, x, y) values ($1, $2, 'Drone', 35, 35)`, [sc, campaign])).error).toBeNull();
	await db.query('delete from public.campaigns where id = $1', [campaign]);
	expect((await db.query('select * from public.vtt_table_signals where campaign_id = $1', [campaign])).rows).toEqual([]);
});
