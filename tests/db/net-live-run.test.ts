import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';
import { newArchitecture, newEntry, newFloor } from '../../src/lib/net/architecture.ts';

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const MEMBER = '10000000-0000-4000-8000-000000000003';
const OUTSIDER = '10000000-0000-4000-8000-000000000004';
const db = new PGlite();
let arch = '';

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
const read = (user: string | null) => as(user, 'select public.net_live_run_view($1) as v', [CAMPAIGN]);
const start = (user: string, architecture = arch, runner = PLAYER, character = 'rook') =>
  as(user, 'select public.start_net_live_run($1,$2,$3,$4)', [CAMPAIGN, architecture, runner, character]);
const state = () => ({ name: 'Secret vault', gmNotes: 'GM SECRET', floors: [
  { ...newFloor('entry', 'Entry'), revealed: true, entries: [{ ...newEntry('gate', 'password'), playerText: 'Locked gate', gmNotes: 'swordfish', dv: 8 }] },
  { ...newFloor('hidden', 'HIDDEN FLOOR'), entries: [{ ...newEntry('hidden-file', 'file'), playerText: 'SECRET FILE' }] }
] });

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    grant usage on schema auth, public to anon, authenticated;
    create table auth.users(id uuid primary key,email text,created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    grant execute on all functions in schema auth to anon,authenticated;
    insert into auth.users(id,email) values ('${GM}','gm@example.com'),('${PLAYER}','player@example.com'),
      ('${MEMBER}','member@example.com'),('${OUTSIDER}','outsider@example.com');`);
  await db.exec(SUPABASE_DEFAULT_GRANTS);
  for (const file of readdirSync('supabase/migrations').sort()) {
    if (file.includes('_campaigns')) await db.exec("insert into public.gms(email) values('gm@example.com')");
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.exec(`insert into public.campaign_members(campaign_id,user_id,role) values
    ('${CAMPAIGN}','${PLAYER}','player'),('${CAMPAIGN}','${MEMBER}','player');
    insert into public.characters(user_id,id,data,updated_at,campaign_id) values
    ('${PLAYER}','rook','{"name":"Rook","extra":{"role":"netrunner"}}',1000,'${CAMPAIGN}');`);
  const made = await as(GM, 'select public.save_net_architecture($1,null,0,$2) as v', [CAMPAIGN, JSON.stringify(state())]);
  arch = (made.rows[0].v as { architectures: { id: string }[] }).architectures[0].id;
});
afterAll(() => db.close());

it('keeps raw runs private and lets only the GM bind a player character to a revealed Architecture', async () => {
  for (const user of [GM, PLAYER, MEMBER, OUTSIDER, null]) {
    expect((await as(user, 'select * from public.net_live_runs')).error).toBe('42501');
    expect((await as(user, 'update public.net_live_runs set character_id=\'fake\'')).error).toBe('42501');
  }
  expect((await start(PLAYER)).error).toBe('42501');
  expect((await start(GM, arch, MEMBER, 'rook')).error).toBe('23514');
  expect((await start(GM)).error).toBeNull();
});

it('returns only revealed path fields and the runner sheet position; updates carry no sheet data', async () => {
  const initial = (await read(MEMBER)).rows[0].v as { run: Record<string, unknown> };
  expect(JSON.stringify(initial)).not.toMatch(/HIDDEN FLOOR|SECRET FILE|GM SECRET|swordfish|"dv"|gmNotes/);
  expect(initial.run).toMatchObject({ runnerName: 'Rook', floorId: null, spent: 0 });
  const before = (await as(MEMBER, 'select revision from public.net_live_run_updates')).rows[0].revision as number;
  await as(PLAYER, `update public.characters set data=$1 where user_id=$2 and id='rook'`, [JSON.stringify({
    name: 'Rook', extra: { role: 'netrunner', netRun: { jackedIn: true, architectureId: arch, floorId: 'entry', spent: 2 } }
  }), PLAYER]);
  const updated = await read(MEMBER);
  expect(updated.error).toBeNull();
  const now = updated.rows[0].v as { run: Record<string, unknown> };
  expect(now.run).toMatchObject({ floorId: 'entry', spent: 2, isRunner: false });
  expect(((await read(PLAYER)).rows[0].v as { run: Record<string, unknown> }).run.isRunner).toBe(true);
  const signal = (await as(MEMBER, 'select * from public.net_live_run_updates')).rows[0];
  expect(signal).toEqual({ campaign_id: CAMPAIGN, revision: before + 1 });
});

it('hiding a floor removes its content and marker from member output; outsiders and anon get nothing', async () => {
  const next = state();
  next.floors[0].revealed = false;
  next.floors[1].revealed = true;
  expect((await as(GM, 'select public.save_net_architecture($1,$2,1,$3)', [CAMPAIGN, arch, JSON.stringify(next)])).error).toBeNull();
  const member = (await read(MEMBER)).rows[0].v as { run: Record<string, unknown> };
  expect(JSON.stringify(member)).not.toMatch(/Locked gate|swordfish|"entry"|"dv"|gmNotes/);
  expect(member.run.floorId).toBeNull();
  for (const user of [OUTSIDER, null]) expect((await read(user)).error).toBe('42501');
});

it('only the GM ends the shared run, and membership revocation removes access', async () => {
  expect((await as(PLAYER, 'select public.end_net_live_run($1)', [CAMPAIGN])).error).toBe('42501');
  expect((await as(GM, 'select public.end_net_live_run($1)', [CAMPAIGN])).error).toBeNull();
  expect((await read(MEMBER)).rows[0].v).toEqual({ run: null });
  await as(GM, 'delete from public.campaign_members where campaign_id=$1 and user_id=$2', [CAMPAIGN, MEMBER]);
  expect((await read(MEMBER)).error).toBe('42501');
  expect((await as(MEMBER, 'select * from public.net_live_run_updates')).rows).toEqual([]);
});

it('guards fork movement and projects only revealed connections', async () => {
  const branch = {
    ...state(), name: 'Fork test', entranceId: 'entry',
    floors: [
      { ...newFloor('entry', 'Entry'), revealed: true, exitLocked: true },
      { ...newFloor('left', 'Left'), revealed: true },
      newFloor('secret-branch', 'Secret branch'),
      { ...newFloor('end', 'End'), revealed: true }
    ],
    connections: [{ from: 'entry', to: 'left' }, { from: 'entry', to: 'secret-branch' }, { from: 'left', to: 'end' }]
  };
  const saved = await as(GM, 'select public.save_net_architecture($1,null,0,$2) as v', [CAMPAIGN, JSON.stringify(branch)]);
  expect(saved.error).toBeNull();
  const id = (saved.rows[0].v as { architectures: { id: string; name: string }[] }).architectures.find(a => a.name === branch.name)!.id;
  expect((await start(GM, id)).error).toBeNull();
  const move = (user: string, floorId: string, branchTrail = [floorId]) => as(user, `update public.characters set data = jsonb_set(data, '{extra,netRun}', $1) where user_id=$2 and id='rook' returning id`, [
    JSON.stringify({ jackedIn: true, architectureId: id, floorId, branchTrail }), PLAYER
  ]);
  expect((await move(OUTSIDER, 'entry')).rows).toEqual([]);
  expect((await move(PLAYER, 'end')).error).toBe('23514');
  expect((await move(PLAYER, 'entry')).error).toBeNull();
  const oversized = Array.from({ length: 101 }, () => 'entry');
  expect((await move(PLAYER, 'entry', oversized)).error).toBe('23514');
  // A client cannot submit a whole path and skip the locked descent.
  expect((await move(PLAYER, 'end', ['entry', 'left', 'end'])).error).toBe('23514');
  expect((await move(PLAYER, 'left', ['entry', 'left'])).error).toBe('23514');
  expect((await move(PLAYER, 'left')).error).toBe('23514');
  expect((await move(PLAYER, 'secret-branch')).error).toBe('23514');
  branch.floors[0].exitLocked = false;
  expect((await as(GM, 'select public.save_net_architecture($1,$2,1,$3)', [CAMPAIGN, id, JSON.stringify(branch)])).error).toBeNull();
  expect((await move(PLAYER, 'end')).error).toBe('23514');
  expect((await move(PLAYER, 'left', ['entry', 'left'])).error).toBeNull();
  expect((await move(PLAYER, 'end', ['entry', 'left', 'end'])).error).toBeNull();
  expect((await move(PLAYER, 'end', ['entry', 'secret-branch', 'end'])).error).toBe('23514');
  expect((await move(PLAYER, 'left', ['entry', 'left'])).error).toBeNull();
  const gm = (await read(GM)).rows[0].v as { run: unknown };
  expect(gm.run).toMatchObject({ floorId: 'left', positionLabel: 'Left', arrivalFrom: 'entry', connections: [
    { from: 'entry', to: 'left' }, { from: 'left', to: 'end' }
  ] });
  const player = await as(PLAYER, 'select public.campaign_net_architectures($1) as v', [CAMPAIGN]);
  expect(JSON.stringify(player.rows)).not.toMatch(/secret-branch|Secret branch/);
  expect(JSON.stringify(gm)).not.toMatch(/secret-branch|Secret branch/);
});
