import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OUTSIDER = '10000000-0000-4000-8000-000000000003';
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
});
afterAll(() => db.close());

it('lets members read events while outsiders and anonymous visitors see nothing', async () => {
  expect((await as(GM, `insert into public.calendar_events(campaign_id,event_date,title,kind) values ($1,'2045-03-04','Rent','rent')`, [campaign])).error).toBeNull();
  for (const user of [GM, PLAYER]) {
    expect((await as(user, 'select title from public.calendar_events where campaign_id = $1', [campaign])).rows).toEqual([{ title: 'Rent' }]);
  }
  for (const user of [OUTSIDER, null]) {
    const read = await as(user, 'select title from public.calendar_events where campaign_id = $1', [campaign]);
    expect(read.rows).toEqual([]);
  }
  expect((await as(OUTSIDER, 'select game_date from public.campaign_calendar where campaign_id = $1', [campaign])).rows).toEqual([]);
});

it('allows only the GM to write events and set the date', async () => {
  for (const user of [PLAYER, OUTSIDER, null]) {
    expect((await as(user, `insert into public.calendar_events(campaign_id,event_date,title) values ($1,'2045-03-05','No')`, [campaign])).error).not.toBeNull();
    expect((await as(user, `select public.set_game_date($1,'2045-03-02'::date)`, [campaign])).error).toBe('42501');
  }
  expect((await as(PLAYER, `update public.calendar_events set title = 'Changed' where campaign_id = $1 returning id`, [campaign])).rows).toEqual([]);
  expect((await as(PLAYER, 'delete from public.calendar_events where campaign_id = $1 returning id', [campaign])).rows).toEqual([]);
  expect((await as(GM, `update public.calendar_events set title = 'Due' where campaign_id = $1 returning id`, [campaign])).rows).toHaveLength(1);
});

it('sets an anchor once, enforces date bounds, and logs backward corrections exactly once', async () => {
  for (const date of ['0001-01-01 BC', '10000-01-01'])
    expect((await as(GM, 'select public.set_game_date($1,$2::date)', [campaign, date])).error).toBe('22023');
  expect((await as(GM, 'select public.set_game_date($1,null)', [campaign])).error).toBe('22023');
  for (const date of ['2045-03-01', '2045-03-05', '2045-03-03', '2045-03-03'])
    expect((await as(GM, 'select public.set_game_date($1,$2::date)', [campaign, date])).error).toBeNull();
  expect((await as(GM, `select public.set_game_date($1,'2045-02-28'::date)`, [campaign])).error).toBe('22023');
  expect((await as(PLAYER, 'select start_date::text,game_date::text from public.campaign_calendar where campaign_id = $1', [campaign])).rows)
    .toEqual([{ start_date: '2045-03-01', game_date: '2045-03-03' }]);
  expect((await as(PLAYER, 'select kind,old_date::text,new_date::text from public.calendar_date_changes where campaign_id = $1 order by id', [campaign])).rows)
    .toEqual([{ kind: 'start', old_date: null, new_date: '2045-03-01' },
      { kind: 'date', old_date: '2045-03-01', new_date: '2045-03-05' },
      { kind: 'date', old_date: '2045-03-05', new_date: '2045-03-03' }]);
  expect((await as(OUTSIDER, 'select * from public.calendar_date_changes where campaign_id = $1', [campaign])).rows).toEqual([]);
});

it('lets only the GM correct Day 1, refuses a start after today, and audits one real change', async () => {
  for (const user of [PLAYER, OUTSIDER, null])
    expect((await as(user, `select public.set_campaign_start($1,'2045-02-20'::date)`, [campaign])).error).toBe('42501');
  expect((await as(GM, `select public.set_campaign_start($1,'2045-03-04'::date)`, [campaign])).error).toBe('22023');
  expect((await as(GM, 'select public.set_campaign_start($1,null)', [campaign])).error).toBe('22023');
  expect((await as(GM, `select public.set_campaign_start($1,'2045-02-20'::date)`, [campaign])).error).toBeNull();
  expect((await as(GM, `select public.set_campaign_start($1,'2045-02-20'::date)`, [campaign])).error).toBeNull();
  expect((await as(PLAYER, 'select start_date::text,game_date::text from public.campaign_calendar where campaign_id = $1', [campaign])).rows)
    .toEqual([{ start_date: '2045-02-20', game_date: '2045-03-03' }]);
  expect((await as(PLAYER, `select kind,old_date::text,new_date::text from public.calendar_date_changes where campaign_id = $1 and kind = 'start' order by id`, [campaign])).rows)
    .toEqual([{ kind: 'start', old_date: null, new_date: '2045-03-01' },
      { kind: 'start', old_date: '2045-03-01', new_date: '2045-02-20' }]);
});

it('keeps the audit append-only, including for the GM', async () => {
  for (const user of [GM, PLAYER]) {
    expect((await as(user, `insert into public.calendar_date_changes(campaign_id,old_date,new_date,changed_by) values ($1,'2045-03-01','2045-03-07',$2)`, [campaign, GM])).error).toBe('42501');
    expect((await as(user, `update public.calendar_date_changes set new_date = '2045-03-07'`)).error).toBe('42501');
    expect((await as(user, 'delete from public.calendar_date_changes')).error).toBe('42501');
    expect((await as(user, `update public.campaign_calendar set game_date = '2045-03-07'`)).error).toBe('42501');
    expect((await as(user, `update public.campaign_calendar set start_date = '2045-02-01'`)).error).toBe('42501');
  }
});
