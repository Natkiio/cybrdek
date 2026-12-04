import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const TEAMMATE = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const db = new PGlite();
let campaign = '';
const path = (owner: string, id: string) => `${owner}/${Buffer.from(id).toString('hex')}`;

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

const add = (user: string | null, name: string) => as(user, `insert into storage.objects (bucket_id, name) values ('character-portraits', $1)`, [name]);
const visible = (user: string | null) => as(user, `select name from storage.objects where bucket_id = 'character-portraits' order by name`);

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
			('${TEAMMATE}', 'teammate@example.com'), ('${RIVAL}', 'rival@example.com');
		create schema storage; grant usage on schema storage to anon, authenticated;
		create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
		create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, unique (bucket_id, name));
		alter table storage.objects enable row level security;
		grant select, insert, update, delete on storage.objects to anon, authenticated;
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms (email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	const code = (await as(GM, `select code from public.campaign_invites where campaign_id = $1`, [campaign])).rows[0].code;
	await as(PLAYER, `select public.join_campaign($1)`, [code]);
	await as(TEAMMATE, `select public.join_campaign($1)`, [code]);
	await as(RIVAL, `select public.create_campaign('Rival')`);
	await as(PLAYER, `select public.save_character($1::uuid, $2, $3::jsonb, $4::bigint)`, [PLAYER, 'portrait/名', '{}', 1000]);
	await db.exec(`update public.characters set campaign_id = '${campaign}' where user_id = '${PLAYER}'`);
});

it('uses a private bucket with a small image cap', async () => {
	expect((await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'character-portraits'`)).rows)
		.toEqual([{ public: false, file_size_limit: 524288, allowed_mime_types: ['image/webp', 'image/jpeg'] }]);
});

it('allows only the owner to add, replace and remove a valid portrait', async () => {
	const name = path(PLAYER, 'portrait/名');
	expect((await add(PLAYER, name)).error).toBeNull();
	for (const user of [GM, TEAMMATE, RIVAL, null]) expect((await add(user, name)).error).not.toBeNull();
	expect((await as(PLAYER, `update storage.objects set name = name where name = $1`, [name])).error).toBeNull();
	expect((await as(GM, `update storage.objects set name = name where name = $1`, [name])).rows).toEqual([]);
	expect((await as(TEAMMATE, `delete from storage.objects where name = $1`, [name])).rows).toEqual([]);
	expect((await as(PLAYER, `delete from storage.objects where name = $1`, [name])).error).toBeNull();
	expect((await visible(PLAYER)).rows).toEqual([]);
});

it('only the owner and current campaign GM can read', async () => {
	const name = path(PLAYER, 'portrait/名');
	await add(PLAYER, name);
	expect((await visible(PLAYER)).rows).toEqual([{ name }]);
	expect((await visible(GM)).rows).toEqual([{ name }]);
	for (const user of [TEAMMATE, RIVAL, null]) expect((await visible(user)).rows).toEqual([]);
	await as(PLAYER, `delete from public.campaign_members where campaign_id = $1 and user_id = $2`, [campaign, PLAYER]);
	expect((await visible(GM)).rows).toEqual([]);
	expect((await visible(PLAYER)).rows).toEqual([{ name }]);
});

it('rejects forged paths and characters that do not exist', async () => {
	for (const name of [path(PLAYER, 'missing'), `${PLAYER}/not-hex`, `${PLAYER}/61/62`, path(GM, 'portrait/名')]) {
		expect((await add(PLAYER, name)).error).not.toBeNull();
	}
});
