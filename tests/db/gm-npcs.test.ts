import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const OWNER = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const db = new PGlite();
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
	await db.exec(`create role anon; create role authenticated;
		create schema auth; grant usage on schema auth, public to anon, authenticated;
		create table auth.users (id uuid primary key);
		insert into auth.users values ('${OWNER}'), ('${OTHER}');
		create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
		grant execute on function auth.uid() to anon, authenticated;
		create table public.campaigns (id uuid primary key);`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	await db.exec(readFileSync('supabase/migrations/20261206100000_gm_npcs.sql', 'utf8'));
});
afterAll(() => db.close());

it('allows the owner to create, read, edit and delete but hides the row from other users', async () => {
	const made = await as(OWNER, `insert into public.gm_npcs (name, ref, hp, sp_head, sp_body)
		values ('Custom Guard', 8, 35, 4, 7) returning id`);
	expect(made.error).toBeNull();
	const id = made.rows[0].id;
	expect((await as(OWNER, 'select name from public.gm_npcs')).rows).toEqual([{ name: 'Custom Guard' }]);
	expect((await as(OTHER, 'select name from public.gm_npcs')).rows).toEqual([]);
	expect((await as(OTHER, 'update public.gm_npcs set name = $1 where id = $2 returning id', ['Stolen', id])).rows).toEqual([]);
	expect((await as(OTHER, 'delete from public.gm_npcs where id = $1 returning id', [id])).rows).toEqual([]);
	expect((await as(OWNER, 'update public.gm_npcs set name = $1 where id = $2 returning name', ['Revised', id])).rows).toEqual([{ name: 'Revised' }]);
	expect((await as(OWNER, 'delete from public.gm_npcs where id = $1 returning id', [id])).rows).toEqual([{ id }]);
});

it('blocks owner spoofing, anonymous access and invalid stat values', async () => {
	expect((await as(OWNER, `insert into public.gm_npcs (owner_id, name, ref, hp, sp_head, sp_body)
		values ($1, 'Fake', 8, 35, 0, 0)`, [OTHER])).error).toBe('42501');
	expect((await as(null, 'select * from public.gm_npcs')).error).toBe('42501');
	expect((await as(null, `insert into public.gm_npcs (name, ref, hp, sp_head, sp_body)
		values ('Fake', 8, 35, 0, 0)`)).error).toBe('42501');
	expect((await as(OWNER, `insert into public.gm_npcs (name, ref, hp, sp_head, sp_body)
		values ('', 8, 35, 0, 0)`)).error).toBe('23514');
	expect((await as(OWNER, `insert into public.gm_npcs (name, ref, hp, sp_head, sp_body)
		values ('Invalid', 8, 0, 0, 0)`)).error).toBe('23514');
});
