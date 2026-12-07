import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const OUTSIDER = '10000000-0000-4000-8000-000000000004';
const ID = '20000000-0000-4000-8000-000000000001';
const PAST = '20000000-0000-4000-8000-000000000002';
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
			('${OTHER}','other@example.com'), ('${OUTSIDER}','outsider@example.com');
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms(email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	const code = (await as(GM, 'select code from public.campaign_invites where campaign_id = $1', [campaign])).rows[0].code;
	await as(PLAYER, 'select public.join_campaign($1)', [code]);
	await as(OTHER, 'select public.join_campaign($1)', [code]);
});
afterAll(() => db.close());

it('allows only the campaign GM to schedule, edit and cancel', async () => {
	for (const user of [PLAYER, OUTSIDER, null]) {
		expect((await as(user, 'insert into public.campaign_sessions (campaign_id,starts_at) values ($1,now() + interval \'1 day\')', [campaign])).error).not.toBeNull();
	}
	expect((await as(GM, 'insert into public.campaign_sessions (id,campaign_id,starts_at,note) values ($1,$2,now() + interval \'1 day\',\'Game\')', [ID,campaign])).error).toBe('42501'); // id is server-owned
	expect((await as(GM, 'insert into public.campaign_sessions (campaign_id,starts_at,note) values ($1,now() + interval \'1 day\',\'Game\') returning id', [campaign])).rows).toHaveLength(1);
	const realId = (await as(GM, 'select id from public.campaign_sessions where campaign_id = $1', [campaign])).rows[0].id;
	expect((await as(PLAYER, 'select id from public.campaign_sessions where id = $1', [realId])).rows).toHaveLength(1);
	expect((await as(OUTSIDER, 'select id from public.campaign_sessions where id = $1', [realId])).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.campaign_sessions set note = \'hack\' where id = $1 returning id', [realId])).rows).toEqual([]);
	expect((await as(PLAYER, 'delete from public.campaign_sessions where id = $1 returning id', [realId])).rows).toEqual([]);
	expect((await as(GM, 'update public.campaign_sessions set note = \'Edited\' where id = $1 returning id', [realId])).rows).toHaveLength(1);
	expect((await as(GM, 'update public.campaign_sessions set note = $1 where id = $2', ['x'.repeat(281), realId])).error).toBe('23514');
	expect((await as(GM, 'delete from public.campaign_sessions where id = $1 returning id', [realId])).rows).toHaveLength(1);
});

it('lets only a player set, change and clear their own answer before start', async () => {
	await db.query('insert into public.campaign_sessions (id,campaign_id,starts_at) values ($1,$2,now() + interval \'1 day\')', [ID,campaign]);
	for (const user of [GM, OUTSIDER, null])
		expect((await as(user, 'insert into public.session_rsvps (session_id,answer) values ($1,\'in\')', [ID])).error).not.toBeNull();
	expect((await as(PLAYER, 'insert into public.session_rsvps (session_id,user_id,answer) values ($1,$2,\'in\')', [ID,OTHER])).error).toBe('42501');
	expect((await as(PLAYER, 'insert into public.session_rsvps (session_id,answer) values ($1,\'in\')', [ID])).error).toBeNull();
	expect((await as(PLAYER, 'update public.session_rsvps set answer = \'unknown\' where session_id = $1', [ID])).error).toBe('23514');
	expect((await as(OTHER, 'insert into public.session_rsvps (session_id,answer) values ($1,\'maybe\')', [ID])).error).toBeNull();
	expect((await as(PLAYER, 'select user_id,answer from public.session_rsvps where session_id = $1', [ID])).rows).toHaveLength(2);
	expect((await as(OUTSIDER, 'select user_id from public.session_rsvps where session_id = $1', [ID])).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.session_rsvps set answer = \'out\' where session_id = $1 and user_id = $2 returning user_id', [ID,OTHER])).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.session_rsvps set answer = \'out\' where session_id = $1 returning user_id', [ID])).rows).toEqual([{ user_id: PLAYER }]);
	expect((await as(PLAYER, 'delete from public.session_rsvps where session_id = $1 and user_id = $2 returning user_id', [ID,OTHER])).rows).toEqual([]);
	expect((await as(PLAYER, 'delete from public.session_rsvps where session_id = $1 returning user_id', [ID])).rows).toEqual([{ user_id: PLAYER }]);
});

it('refuses all RSVP writes after start, including clearing an earlier answer', async () => {
	await db.query('insert into public.campaign_sessions (id,campaign_id,starts_at) values ($1,$2,now() + interval \'1 day\')', [PAST,campaign]);
	expect((await as(PLAYER, 'insert into public.session_rsvps (session_id,answer) values ($1,\'in\')', [PAST])).error).toBeNull();
	await db.query('update public.campaign_sessions set starts_at = now() - interval \'1 minute\' where id = $1', [PAST]);
	expect((await as(OTHER, 'insert into public.session_rsvps (session_id,answer) values ($1,\'in\')', [PAST])).error).toBe('42501');
	expect((await as(PLAYER, 'update public.session_rsvps set answer = \'out\' where session_id = $1 returning user_id', [PAST])).rows).toEqual([]);
	expect((await as(PLAYER, 'delete from public.session_rsvps where session_id = $1 returning user_id', [PAST])).rows).toEqual([]);
});

it('refuses a former member even while the session is upcoming', async () => {
	await as(OTHER, 'delete from public.campaign_members where campaign_id = $1 and user_id = $2', [campaign, OTHER]);
	expect((await as(OTHER, 'insert into public.session_rsvps (session_id,answer) values ($1,\'in\')', [ID])).error).toBe('42501');
	expect((await as(OTHER, 'update public.session_rsvps set answer = \'out\' where session_id = $1 returning user_id', [ID])).rows).toEqual([]);
	expect((await as(OTHER, 'delete from public.session_rsvps where session_id = $1 returning user_id', [ID])).rows).toEqual([]);
});
