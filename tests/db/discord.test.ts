import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

// #86: the Discord webhook is a secret no browser role can read, and posts are
// checked in the database before the Edge Function sends anything.
const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const HOOK = 'https://discord.com/api/webhooks/123456789012/abcdefghijklmnopqrstuvwxyz_1234';
const db = new PGlite();
let campaign = '';

async function as(user: string | null | 'service', sql: string, params: unknown[] = []) {
	const role = user === 'service' ? 'service_role' : user ? 'authenticated' : 'anon';
	await db.exec(`begin; set local role ${role}; select set_config('test.uid', '${user && user !== 'service' ? user : ''}', true);`);
	try {
		const result = await db.query<Record<string, unknown>>(sql, params);
		await db.exec('commit');
		return { rows: result.rows, error: null as string | null };
	} catch (error) {
		await db.exec('rollback');
		return { rows: [], error: (error as { code?: string }).code ?? String(error) };
	}
}

const connect = (user: string | null, url: string | null) => as(user, 'select public.set_discord_webhook($1, $2)', [campaign, url]);
// The Edge Function calls this as the service role, for the user it verified.
const prepare = (user: string | null, kind: string, source: string | null = null) =>
	as('service', 'select public.discord_prepare($1, $2, $3, $4) as p', [user, campaign, kind, source]);
const roll = (user: string, id: string, hidden = false, result = '{"rolls":[7],"modifier":10,"total":17}') =>
	as(user, `insert into public.campaign_rolls (id, campaign_id, user_id, rolled_at, label, kind, result, hidden)
	values ($1, $2, $3, now(), 'Handgun', 'skill', $5::jsonb, $4)`, [id, campaign, user, hidden, result]);
const R1 = '30000000-0000-4000-8000-000000000001';
const R2 = '30000000-0000-4000-8000-000000000002';
const R3 = '30000000-0000-4000-8000-000000000003';

beforeAll(async () => {
	await db.exec(`
		create role anon; create role authenticated; create role service_role;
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
	await as(OTHER, 'select public.join_campaign($1)', [code]);
	await as(RIVAL, `select public.create_campaign('Rival')`);
});
afterAll(() => db.close());

it('lets only the GM connect a real Discord webhook, and nobody read it back', async () => {
	expect((await connect(PLAYER, HOOK)).error).toBe('42501');
	expect((await connect(RIVAL, HOOK)).error).toBe('42501');
	expect((await connect(GM, 'https://evil.example/api/webhooks/1/x')).error).toBe('22023');
	expect((await connect(GM, HOOK)).error).toBeNull();
	for (const user of [GM, PLAYER, null]) expect((await as(user, 'select * from public.campaign_discord')).error).toBe('42501');
	expect((await as(GM, 'select connected, hint from public.discord_status($1)', [campaign])).rows).toEqual([{ connected: true, hint: '…1234' }]);
	expect((await as(PLAYER, 'select * from public.discord_status($1)', [campaign])).error).toBe('42501');
	expect((await as(PLAYER, 'select public.discord_enabled($1) as on', [campaign])).rows).toEqual([{ on: true }]);
	expect((await as(RIVAL, 'select public.discord_enabled($1) as on', [campaign])).rows).toEqual([{ on: false }]);
});

it('keeps the send and finish steps for the Edge Function only', async () => {
	const p = (await prepare(GM, 'test')).rows[0].p as { delivery: string; kind: string; campaign: string };
	expect(p).toMatchObject({ kind: 'test', campaign: 'Table' });
	expect(JSON.stringify(p)).not.toContain('discord.com');
	for (const user of [GM, PLAYER]) {
		expect((await as(user, 'select public.discord_target($1)', [p.delivery])).error).toBe('42501');
		expect((await as(user, 'select public.discord_finish($1, true, 204)', [p.delivery])).error).toBe('42501');
	}
	expect((await as('service', 'select public.discord_target($1) as url', [p.delivery])).rows).toEqual([{ url: HOOK }]);
	await as('service', 'select public.discord_finish($1, true, 204)', [p.delivery]);
	expect((await as('service', 'select public.discord_target($1) as url', [p.delivery])).rows).toEqual([{ url: null }]);
	expect((await as(GM, 'select status, http_status from public.discord_deliveries')).rows).toEqual([{ status: 'sent', http_status: 204 }]);
});

it('posts only your own visible roll, once (a failed post can be retried)', async () => {
	await roll(PLAYER, R1);
	await roll(GM, R2, true);
	await roll(OTHER, R3);
	expect((await prepare(PLAYER, 'test')).error).toBe('42501');
	expect((await prepare(PLAYER, 'roll', R3)).error).toBe('P0002'); // someone else's
	expect((await prepare(GM, 'roll', R2)).error).toBe('P0002'); // hidden
	expect((await prepare(PLAYER, 'roll', 'not-a-uuid')).error).toBe('P0002');
	expect((await prepare(RIVAL, 'roll', R1)).error).toBe('42501');
	const first = (await prepare(PLAYER, 'roll', R1)).rows[0].p as Record<string, unknown>;
	expect(first).toMatchObject({ kind: 'roll', roller: 'Player', label: 'Handgun', result: { rolls: [7], modifier: 10, total: 17 } });
	await as('service', 'select public.discord_finish($1, false, 500)', [first.delivery]);
	const retry = (await prepare(PLAYER, 'roll', R1)).rows[0].p as Record<string, unknown>;
	await as('service', 'select public.discord_finish($1, true, 204)', [retry.delivery]);
	expect((await prepare(PLAYER, 'roll', R1)).error).toBe('P0007');
	expect((await as(PLAYER, 'select count(*)::int as n from public.discord_deliveries')).rows).toEqual([{ n: 1 }]);
	expect((await as(OTHER, 'select count(*)::int as n from public.discord_deliveries')).rows).toEqual([{ n: 0 }]);
});

it('cannot be prepared from a browser, so nothing can be left stuck or eat the rate limit', async () => {
	for (const user of [GM, PLAYER, null]) {
		expect((await as(user, 'select public.discord_prepare($1, $2, $3, $4)', [user, campaign, 'test', null])).error).toBe('42501');
	}
});

it('lets a roll whose post crashed be posted again after two minutes', async () => {
	const R4 = '30000000-0000-4000-8000-000000000004';
	await roll(PLAYER, R4);
	expect((await prepare(PLAYER, 'roll', R4)).error).toBeNull(); // the function dies before finishing
	expect((await prepare(PLAYER, 'roll', R4)).error).toBe('P0007'); // maybe still sending
	await db.exec(`update public.discord_deliveries set requested_at = now() - interval '3 minutes' where source_id = '${R4}'`);
	expect((await prepare(PLAYER, 'roll', R4)).error).toBeNull();
});

it('posts only dice numbers, never text smuggled into a roll', async () => {
	const R5 = '30000000-0000-4000-8000-000000000005';
	await roll(PLAYER, R5, false, '{"rolls":["**bold**","[click](https://example.com)"],"modifier":0,"total":3}');
	expect((await prepare(PLAYER, 'roll', R5)).error).toBe('22023');
});

it('rate-limits a campaign to 20 posts in 10 minutes', async () => {
	let last: string | null = null;
	for (let i = 0; i < 20 && !last; i++) last = (await prepare(GM, 'test')).error;
	expect(last ?? (await prepare(GM, 'test')).error).toBe('P0006');
});

it('stops posting once the GM disconnects', async () => {
	await db.exec('delete from public.discord_deliveries');
	expect((await connect(GM, null)).error).toBeNull();
	expect((await prepare(GM, 'test')).error).toBe('P0008');
	expect((await as(GM, 'select connected from public.discord_status($1)', [campaign])).rows).toEqual([{ connected: false }]);
});
