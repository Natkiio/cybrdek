import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

// #83: campaign members read the recap timeline; only that campaign's GMs write it.
const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OUTSIDER = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const db = new PGlite();
let campaign = '';
let rivalCampaign = '';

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

const insert = (user: string | null, title: string, campaignId: string, date = '2026-12-01') =>
	as(user, `insert into public.campaign_recaps (campaign_id, session_date, title, body)
		values ($1, $2, $3, 'We met [[Topaz]].') returning id, author`, [campaignId, date, title]);
const timeline = (user: string | null) =>
	as(user, 'select title from public.campaign_recaps order by session_date, created_at');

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
			('${OUTSIDER}', 'outsider@example.com'), ('${RIVAL}', 'rival@example.com');
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms (email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	rivalCampaign = (await as(RIVAL, `select public.create_campaign('Rival') as id`)).rows[0].id as string;
	const code = (await as(GM, 'select code from public.campaign_invites where campaign_id = $1', [campaign])).rows[0].code;
	await as(PLAYER, 'select public.join_campaign($1)', [code]);
});
afterAll(() => db.close());

it('lets the GM write a recap that every member reads and nobody else sees', async () => {
	const made = await insert(GM, 'Session 1', campaign);
	expect(made.error).toBeNull();
	expect(made.rows[0].author).toBe(GM);
	expect((await timeline(GM)).rows).toEqual([{ title: 'Session 1' }]);
	expect((await timeline(PLAYER)).rows).toEqual([{ title: 'Session 1' }]);
	expect((await timeline(OUTSIDER)).rows).toEqual([]);
	expect((await timeline(RIVAL)).rows).toEqual([]);
	expect((await timeline(null)).error).toBe('42501');
});

it('lets the GM edit and delete, but never a player, an outsider or another GM', async () => {
	const id = (await insert(GM, 'Draft', campaign, '2026-12-05')).rows[0].id;
	for (const user of [PLAYER, OUTSIDER, RIVAL]) {
		expect((await as(user, 'update public.campaign_recaps set title = $1 where id = $2 returning id', ['Stolen', id])).rows).toEqual([]);
		expect((await as(user, 'delete from public.campaign_recaps where id = $1 returning id', [id])).rows).toEqual([]);
	}
	expect((await as(GM, `update public.campaign_recaps set title = 'Session 2', session_date = '2026-12-06'
		where id = $1 returning title, session_date::text as day`, [id])).rows).toEqual([{ title: 'Session 2', day: '2026-12-06' }]);
	expect((await timeline(PLAYER)).rows.map((row) => row.title)).toEqual(['Session 1', 'Session 2']);
	expect((await as(GM, 'delete from public.campaign_recaps where id = $1 returning id', [id])).rows).toEqual([{ id }]);
	expect((await timeline(PLAYER)).rows).toEqual([{ title: 'Session 1' }]);
});

it("blocks players, other campaigns' GMs, moved recaps and spoofed authors", async () => {
	expect((await insert(PLAYER, 'Player recap', campaign)).error).toBe('42501');
	expect((await insert(OUTSIDER, 'Outsider recap', campaign)).error).toBe('42501');
	expect((await insert(RIVAL, 'Rival recap', campaign)).error).toBe('42501');
	expect((await insert(GM, 'Wrong table', rivalCampaign)).error).toBe('42501');
	expect((await insert(null, 'Anonymous', campaign)).error).toBe('42501');
	expect((await as(GM, `insert into public.campaign_recaps (campaign_id, author, title) values ($1, $2, 'Spoof')`,
		[campaign, PLAYER])).error).toBe('42501');
	expect((await as(GM, 'update public.campaign_recaps set campaign_id = $1', [rivalCampaign])).error).toBe('42501');
	expect((await as(GM, 'update public.campaign_recaps set author = $1', [PLAYER])).error).toBe('42501');
});

it('rejects empty titles and recaps that are not short', async () => {
	expect((await insert(GM, '   ', campaign)).error).toBe('23514');
	expect((await as(GM, `insert into public.campaign_recaps (campaign_id, title, body) values ($1, 'Long', $2)`,
		[campaign, 'x'.repeat(4001)])).error).toBe('23514');
});

it('drops the recaps with the campaign and keeps them if the author account goes', async () => {
	const kept = await insert(GM, 'History', campaign);
	await db.exec(`delete from auth.users where id = '${GM}'`);
	expect((await timeline(PLAYER)).rows.map((row) => row.title)).toContain('History');
	await db.exec(`delete from public.campaigns where id = '${campaign}'`);
	expect((await as(null, 'select 1')).error).toBeNull();
	expect((await db.query('select id from public.campaign_recaps where id = $1', [kept.rows[0].id])).rows).toEqual([]);
});
