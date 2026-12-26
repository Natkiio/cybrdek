// Fog of war on the battle table (#179), on real Postgres (PGlite) with our
// real migrations: what players are sent when the GM hides part of the map.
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
	scene = (await as(GM, `insert into public.vtt_scenes (campaign_id, map_id, name, grid_size) values ($1, $2, 'Docks', 70) returning id`,
		[campaign, map])).rows[0].id as string;
	await as(GM, 'select public.vtt_set_active_scene($1, $2)', [campaign, scene]);
	await token(GM, { label: 'Rook', owner_id: PLAYER, character_id: 'rook', x: 1225, y: 595 }); // deep in the fog
	await token(GM, { label: 'Lookout', x: 105, y: 105 });
	await token(GM, { label: 'Ambush', x: 805, y: 385 });
});
afterAll(() => db.close());

const reveal = (user: string, x: number, y: number, w: number, h: number, game = campaign, sceneId = scene) =>
	as(user, 'insert into public.vtt_reveals (scene_id, campaign_id, x, y, w, h) values ($1, $2, $3, $4, $5, $6) returning id',
		[sceneId, game, x, y, w, h]);
const tick = async () =>
	(await as(PLAYER, 'select revision from public.vtt_table_signals where campaign_id = $1', [campaign])).rows[0]?.revision as number;

it('shows every token while the scene has no fog', async () => {
	expect(await labels(PLAYER)).toEqual(['Ambush', 'Lookout', 'Rook']);
});

it('lets only the GM turn fog on, and then players see only their own token', async () => {
	expect((await as(PLAYER, 'update public.vtt_scenes set fog = true where id = $1 returning id', [scene])).rows).toEqual([]);
	expect((await as(GM, 'update public.vtt_scenes set fog = true where id = $1', [scene])).error).toBeNull();
	expect(await labels(PLAYER)).toEqual(['Rook']);
	expect(await labels(OTHER)).toEqual([]);
	expect(await labels(GM)).toEqual(['Ambush', 'Lookout', 'Rook']);
});

it('sends players the tokens inside revealed areas, and ticks the signal so screens refetch', async () => {
	const before = await tick();
	expect((await reveal(PLAYER, 0, 0, 210, 210)).error).toBe('42501');
	expect((await reveal(GM, 0, 0, 210, 210)).error).toBeNull();
	expect(await tick()).toBe(before + 1);
	expect(await labels(OTHER)).toEqual(['Lookout']);
	expect(await labels(PLAYER)).toEqual(['Lookout', 'Rook']);
	// Members can read the revealed areas, to draw the fog; a rival campaign can't.
	expect((await as(PLAYER, 'select x, y, w, h from public.vtt_reveals')).rows).toEqual([{ x: 0, y: 0, w: 210, h: 210 }]);
	expect((await as(RIVAL, 'select id from public.vtt_reveals')).rows).toEqual([]);
});

it('withholds a token that moves out of view, and shows one that moves into it', async () => {
	const rows = (await as(GM, 'select id, label, revision from public.vtt_tokens')).rows;
	const lookout = rows.find((r) => r.label === 'Lookout')!;
	const ambush = rows.find((r) => r.label === 'Ambush')!;
	await move(GM, lookout.id, 525, 525, lookout.revision);
	await move(GM, ambush.id, 175, 175, ambush.revision);
	expect(await labels(OTHER)).toEqual(['Ambush']);
});

it('covers an area again when the GM removes the reveal', async () => {
	expect((await as(PLAYER, 'delete from public.vtt_reveals returning id')).rows).toEqual([]);
	expect((await as(GM, 'delete from public.vtt_reveals returning id')).rows).toHaveLength(1);
	expect(await labels(OTHER)).toEqual([]);
});

it('keeps a player moving their own token through the fog', async () => {
	const rook = (await as(PLAYER, `select id, revision from public.vtt_tokens where label = 'Rook'`)).rows[0];
	expect((await move(PLAYER, rook.id, 1155, 595, rook.revision)).error).toBeNull();
	expect(await labels(PLAYER)).toEqual(['Rook']);
});

it("refuses reveals on another campaign's scene and never answers the visibility checks for outsiders", async () => {
	expect((await reveal(RIVAL, 0, 0, 100, 100, rivalGame)).error).toBe('23514');
	expect((await reveal(GM, 0, 0, 0, 100)).error).toBe('23514');
	expect((await as(RIVAL, 'select public.vtt_player_sees($1, null, 105, 105) as v', [scene])).rows).toEqual([{ v: false }]);
	expect((await as(RIVAL, 'select public.vtt_scene_on_table($1) as v', [scene])).rows).toEqual([{ v: false }]);
});

it('keeps a scene the GM is preparing, its tokens and its reveals away from players', async () => {
	const prep = (await as(GM, `insert into public.vtt_scenes (campaign_id, map_id, name, grid_size) values ($1, $2, 'Secret ambush', 70) returning id`,
		[campaign, map])).rows[0].id as string;
	await token(GM, { scene_id: prep, label: 'Assassin', x: 105, y: 105 }); // fog is off there
	await token(GM, { scene_id: prep, label: 'Mine', owner_id: PLAYER, x: 175, y: 105 });
	expect((await reveal(GM, 0, 0, 210, 210, campaign, prep)).error).toBeNull();
	const sceneNames = async (user: string) => (await as(user, 'select name from public.vtt_scenes order by name')).rows.map((r) => r.name);
	expect(await sceneNames(PLAYER)).toEqual(['Docks']);
	expect(await sceneNames(GM)).toEqual(['Docks', 'Secret ambush']);
	expect((await as(PLAYER, 'select label from public.vtt_tokens where scene_id = $1', [prep])).rows).toEqual([]); // not even their own
	expect((await as(PLAYER, 'select id from public.vtt_reveals where scene_id = $1', [prep])).rows).toEqual([]);
	expect((await as(PLAYER, 'select public.vtt_player_sees($1, null, 105, 105) as v', [prep])).rows).toEqual([{ v: false }]);
	expect((await as(GM, 'select label from public.vtt_tokens where scene_id = $1 order by label', [prep])).rows.map((r) => r.label))
		.toEqual(['Assassin', 'Mine']);

	// Once the GM puts it on the table, players see it (fog is off there).
	await as(GM, 'select public.vtt_set_active_scene($1, $2)', [campaign, prep]);
	expect(await sceneNames(PLAYER)).toEqual(['Secret ambush']);
	expect((await as(PLAYER, 'select label from public.vtt_tokens where scene_id = $1 order by label', [prep])).rows.map((r) => r.label))
		.toEqual(['Assassin', 'Mine']);
	// And the scene that left the table goes quiet, fog or not.
	expect((await as(PLAYER, 'select label from public.vtt_tokens where scene_id = $1', [scene])).rows).toEqual([]);
});
