import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const GM = '10000000-0000-4000-8000-000000000001';
const PLAYER = '10000000-0000-4000-8000-000000000002';
const OTHER = '10000000-0000-4000-8000-000000000003';
const RIVAL = '10000000-0000-4000-8000-000000000004';
const db = new PGlite();
let campaign = '';
let rivalCampaign = '';

async function as(user: string | null, sql: string, params: unknown[] = []) {
	await db.exec(`begin; set local role ${user ? 'authenticated' : 'anon'}; select set_config('test.uid', '${user ?? ''}', true);`);
	try {
		const result = await db.query<Record<string, unknown>>(sql, params);
		await db.exec('commit');
		return { rows: result.rows, affected: result.affectedRows ?? 0, error: null as string | null };
	} catch (error) {
		await db.exec('rollback');
		return { rows: [], affected: 0, error: (error as { code?: string }).code ?? String(error) };
	}
}

const insert = (user: string | null, title: string, campaignId: string | null, shared = false) =>
	as(user, `insert into public.journal_entries (title, body, campaign_id, shared_with_gm)
		values ($1, 'private body', $2, $3) returning id`, [title, campaignId, shared]);
const visible = (user: string | null) => as(user, 'select title from public.journal_entries order by title');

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
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	for (const file of readdirSync('supabase/migrations').sort()) {
		if (file.includes('_campaigns')) await db.exec(`insert into public.gms (email) values ('gm@example.com')`);
		await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
	}
	campaign = (await as(GM, `select public.create_campaign('Table') as id`)).rows[0].id as string;
	rivalCampaign = (await as(RIVAL, `select public.create_campaign('Rival') as id`)).rows[0].id as string;
	const code = (await as(GM, `select code from public.campaign_invites where campaign_id = $1`, [campaign])).rows[0].code;
	await as(PLAYER, 'select public.join_campaign($1)', [code]);
	await as(OTHER, 'select public.join_campaign($1)', [code]);
});
afterAll(() => db.close());

it('keeps an unshared entry private and lets its owner edit and delete it', async () => {
	const made = await insert(PLAYER, 'Private', campaign);
	expect(made.error).toBeNull();
	const id = made.rows[0].id;
	expect((await visible(PLAYER)).rows).toEqual([{ title: 'Private' }]);
	for (const user of [GM, OTHER, RIVAL, null]) expect((await visible(user)).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.journal_entries set body = $1 where id = $2 returning body', ['edited', id])).rows)
		.toEqual([{ body: 'edited' }]);
	expect((await as(OTHER, 'delete from public.journal_entries where id = $1 returning id', [id])).rows).toEqual([]);
	expect((await as(PLAYER, 'delete from public.journal_entries where id = $1 returning id', [id])).rows).toEqual([{ id }]);
});

it('shows only explicitly shared entries to the linked campaign GM, read-only', async () => {
	const shared = await insert(PLAYER, 'Shared', campaign, true);
	expect(shared.error).toBeNull();
	expect((await visible(GM)).rows).toEqual([{ title: 'Shared' }]);
	expect((await visible(RIVAL)).rows).toEqual([]);
	expect((await visible(OTHER)).rows).toEqual([]);
	expect((await as(GM, 'update public.journal_entries set title = $1 where id = $2 returning id', ['Stolen', shared.rows[0].id])).rows).toEqual([]);
	expect((await as(GM, 'delete from public.journal_entries where id = $1 returning id', [shared.rows[0].id])).rows).toEqual([]);
	expect((await as(PLAYER, 'update public.journal_entries set shared_with_gm = false where id = $1', [shared.rows[0].id])).error).toBeNull();
	expect((await visible(GM)).rows).toEqual([]);
	expect((await visible(PLAYER)).rows.map((row) => row.title)).toEqual(['Shared']);
});

it("can't share with the GM of a campaign the player isn't in", async () => {
	expect((await insert(PLAYER, 'Pushed', rivalCampaign, true)).error).toBe('42501');
	const parked = await insert(PLAYER, 'Parked', rivalCampaign);
	expect(parked.error).toBeNull();
	expect((await as(PLAYER, 'update public.journal_entries set shared_with_gm = true where id = $1', [parked.rows[0].id])).error).toBe('42501');
	expect((await as(PLAYER, 'update public.journal_entries set campaign_id = $1 where id = $2', [rivalCampaign, parked.rows[0].id])).error).toBeNull();
	const moved = await insert(PLAYER, 'Moved', campaign, true);
	expect((await as(PLAYER, 'update public.journal_entries set campaign_id = $1 where id = $2', [rivalCampaign, moved.rows[0].id])).error).toBe('42501');
	expect((await visible(RIVAL)).rows).toEqual([]);
	await as(PLAYER, 'delete from public.journal_entries where title in ($1, $2)', ['Parked', 'Moved']);
});

it('rejects spoofed ownership, anonymous writes and oversized content', async () => {
	expect((await as(PLAYER, `insert into public.journal_entries (owner, title) values ($1, 'Spoof')`, [OTHER])).error).toBe('42501');
	expect((await as(PLAYER, 'update public.journal_entries set owner = $1', [OTHER])).error).toBe('42501');
	expect((await insert(null, 'Anonymous', campaign)).error).toBe('42501');
	expect((await visible(null)).error).toBe('42501');
	expect((await insert(PLAYER, '', campaign)).error).toBe('23514');
	expect((await as(PLAYER, `insert into public.journal_entries (title, body) values ('Long', $1)`, ['x'.repeat(20_001)])).error).toBe('23514');
});
