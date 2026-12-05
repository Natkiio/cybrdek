import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const ID = '20000000-0000-4000-8000-000000000001';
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

const send = (user: string | null, recipient: string, id = ID, imagePath: string | null = null) =>
	as(user, `insert into public.campaign_messages (id,campaign_id,recipient,from_label,body,image_path)
		values ($1,$2,$3,'UNKNOWN NUMBER','A job for you',$4) returning id`, [id, campaign, recipient, imagePath]);
const visible = (user: string | null) => as(user, 'select id from public.campaign_messages order by id');
const image = (user: string | null, name: string) => as(user,
	`insert into storage.objects (bucket_id,name) values ('campaign-message-images',$1)`, [name]);
const images = (user: string | null) => as(user,
	`select name from storage.objects where bucket_id = 'campaign-message-images'`);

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
	await as(OTHER, 'select public.join_campaign($1)', [code]);
	await as(RIVAL, `select public.create_campaign('Rival')`);
});
afterAll(() => db.close());

it('publishes the table to Realtime', async () => {
	expect((await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'campaign_messages'`)).rows)
		.toEqual([{ tablename: 'campaign_messages' }]);
});

it('allows only the campaign GM to send to a member', async () => {
	for (const user of [PLAYER, OTHER, RIVAL, null]) expect((await send(user, PLAYER)).error).not.toBeNull();
	expect((await send(GM, RIVAL)).error).toBe('42501');
	expect((await as(GM, `insert into public.campaign_messages (id,campaign_id,sender,recipient,from_label,body)
		values ($1,$2,$3,$4,'FROM','body')`, [ID, campaign, OTHER, PLAYER])).error).toBe('42501');
	expect((await send(GM, PLAYER)).error).toBeNull();
});

it('lets only the recipient and that campaign GM read; recipient changes only read_at', async () => {
	expect((await visible(PLAYER)).rows).toEqual([{ id: ID }]);
	expect((await visible(GM)).rows).toEqual([{ id: ID }]);
	for (const user of [OTHER, RIVAL, null]) expect((await visible(user)).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.campaign_messages set read_at = now() where id = $1 returning read_at', [ID])).rows[0].read_at).toBeTruthy();
	expect((await as(PLAYER, `update public.campaign_messages set body = 'changed' where id = $1`, [ID])).error).toBe('42501');
	expect((await as(GM, 'update public.campaign_messages set read_at = now() where id = $1 returning id', [ID])).rows).toEqual([]);
	expect((await as(OTHER, 'update public.campaign_messages set read_at = now() where id = $1 returning id', [ID])).rows).toEqual([]);
	expect((await as(PLAYER, 'delete from public.campaign_messages where id = $1 returning id', [ID])).rows).toEqual([]);
});

it('keeps images private, size limited, and under GM control', async () => {
	const path = `${campaign}/${ID}`;
	expect((await db.query(`select public,file_size_limit,allowed_mime_types from storage.buckets where id = 'campaign-message-images'`)).rows)
		.toEqual([{ public: false, file_size_limit: 2097152, allowed_mime_types: ['image/webp','image/jpeg','image/png'] }]);
	expect((await image(GM, path)).error).toBeNull();
	for (const user of [PLAYER, OTHER, RIVAL, null]) expect((await image(user, `${campaign}/20000000-0000-4000-8000-000000000002`)).error).not.toBeNull();
	expect((await images(PLAYER)).rows).toEqual([]); // message above has no image_path
	expect((await send(GM, PLAYER, '20000000-0000-4000-8000-000000000002', `${campaign}/20000000-0000-4000-8000-000000000002`)).error).toBeNull();
	expect((await image(GM, `${campaign}/20000000-0000-4000-8000-000000000002`)).error).toBeNull();
	expect((await images(PLAYER)).rows).toEqual([{ name: `${campaign}/20000000-0000-4000-8000-000000000002` }]);
	expect((await images(OTHER)).rows).toEqual([]);
	expect((await images(RIVAL)).rows).toEqual([]);
	expect((await as(PLAYER, `delete from storage.objects where bucket_id = 'campaign-message-images' returning name`)).rows).toEqual([]);
	expect((await as(GM, `delete from storage.objects where bucket_id = 'campaign-message-images' returning name`)).rows).toHaveLength(2);
	expect((await as(GM, 'delete from public.campaign_messages where id = $1 returning id', [ID])).rows).toEqual([{ id: ID }]);
});

it('rejects invalid text and forged image paths', async () => {
	expect((await as(GM, `insert into public.campaign_messages (campaign_id,recipient,from_label,body) values ($1,$2,'','body')`, [campaign,PLAYER])).error).toBe('23514');
	expect((await as(GM, `insert into public.campaign_messages (campaign_id,recipient,from_label,body) values ($1,$2,'FROM',$3)`, [campaign,PLAYER,'x'.repeat(5001)])).error).toBe('23514');
	expect((await send(GM, PLAYER, '20000000-0000-4000-8000-000000000003', `${campaign}/${ID}`)).error).toBe('23514');
	expect((await image(GM, 'invalid/path')).error).toBe('42501');
});
