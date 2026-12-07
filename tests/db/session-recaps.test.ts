import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OUTSIDER = '10000000-0000-4000-8000-000000000003';
const db = new PGlite();
let campaign = '';
let past = '';
let future = '';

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
      ('${GM}','gm@example.com'), ('${PLAYER}','player@example.com'), ('${OUTSIDER}','outsider@example.com');
  `);
  await db.exec(SUPABASE_DEFAULT_GRANTS);
  for (const file of readdirSync('supabase/migrations').sort()) {
    if (file.includes('_campaigns')) await db.exec(`insert into public.gms(email) values ('gm@example.com')`);
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
  const code = (await as(GM, 'select code from public.campaign_invites where campaign_id = $1', [campaign])).rows[0].code;
  await as(PLAYER, 'select public.join_campaign($1)', [code]);
  past = (await as(GM, `insert into public.campaign_sessions(campaign_id,starts_at) values ($1,now() - interval '1 day') returning id`, [campaign])).rows[0].id as string;
  future = (await as(GM, `insert into public.campaign_sessions(campaign_id,starts_at) values ($1,now() + interval '1 day') returning id`, [campaign])).rows[0].id as string;
});
afterAll(() => db.close());

it('keeps GM drafts private and gives members only published recaps', async () => {
  expect((await as(PLAYER, 'insert into public.session_recaps(session_id,body) values ($1,\'fake\')', [past])).error).toBe('42501');
  expect((await as(GM, 'insert into public.session_recaps(session_id,body) values ($1,\'Draft\')', [past])).error).toBeNull();
  expect((await as(GM, 'select body from public.session_recaps where session_id = $1', [past])).rows).toHaveLength(1);
  expect((await as(PLAYER, 'select body from public.session_recaps where session_id = $1', [past])).rows).toEqual([]);
  expect((await as(GM, 'update public.session_recaps set published_at = now() where session_id = $1', [past])).error).toBeNull();
  expect((await as(PLAYER, 'select body from public.session_recaps where session_id = $1', [past])).rows).toEqual([{ body: 'Draft' }]);
  expect((await as(OUTSIDER, 'select body from public.session_recaps where session_id = $1', [past])).rows).toEqual([]);
  expect((await as(PLAYER, 'update public.session_recaps set body = \'hack\' where session_id = $1 returning body', [past])).rows).toEqual([]);
  expect((await as(GM, 'update public.session_recaps set published_at = null where session_id = $1', [past])).error).toBeNull();
  expect((await as(PLAYER, 'select body from public.session_recaps where session_id = $1', [past])).rows).toEqual([]);
});

it('rejects publishing early, empty content and client-owned timestamps', async () => {
  expect((await as(GM, 'insert into public.session_recaps(session_id,body,published_at) values ($1,\'Soon\',now())', [future])).error).toBe('22023');
  expect((await as(GM, 'update public.session_recaps set body = \'\', published_at = now() where session_id = $1', [past])).error).toBe('22023');
  expect((await as(GM, 'update public.session_recaps set updated_at = now() where session_id = $1', [past])).error).toBe('42501');
});

it('keeps past sessions and their recaps when cancellation is attempted', async () => {
  expect((await as(GM, 'delete from public.campaign_sessions where id = $1 returning id', [past])).rows).toEqual([]);
  expect((await as(GM, 'select body from public.session_recaps where session_id = $1', [past])).rows).toEqual([{ body: 'Draft' }]);
  expect((await as(GM, 'delete from public.campaign_sessions where id = $1 returning id', [future])).rows).toEqual([{ id: future }]);
});
