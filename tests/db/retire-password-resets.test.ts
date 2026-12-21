// Reset codes are retired (#206): after every migration, on real Postgres
// (PGlite), the table and its three functions are gone and is_gm() still works.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { SUPABASE_DEFAULT_GRANTS } from './supabase-defaults.ts';

const db = new PGlite();

beforeAll(async () => {
	await db.exec(`
		create role anon; create role authenticated; create role service_role;
		create schema auth;
		grant usage on schema auth, public to anon, authenticated, service_role;
		create table auth.users (id uuid primary key, email text, created_at timestamptz default now());
		create function auth.uid() returns uuid language sql stable as
			$$ select nullif(current_setting('test.uid', true), '')::uuid $$;
		create function auth.jwt() returns jsonb language sql stable as
			$$ select jsonb_build_object('email', nullif(current_setting('test.email', true), '')) $$;
		grant execute on all functions in schema auth to anon, authenticated, service_role;
	`);
	await db.exec(SUPABASE_DEFAULT_GRANTS);
	await db.exec(`alter default privileges in schema public grant all on functions to service_role`);
	const dir = 'supabase/migrations';
	for (const file of readdirSync(dir).sort()) await db.exec(readFileSync(`${dir}/${file}`, 'utf8'));
});

const exists = async (sql: string) => (await db.query<{ found: string | null }>(`select ${sql} as found`)).rows[0].found !== null;

describe('retiring reset codes', () => {
	it('drops the password_resets table', async () => {
		expect(await exists(`to_regclass('public.password_resets')::text`)).toBe(false);
	});

	it.each(['public.issue_password_reset(text)', 'public.claim_password_reset(text, text)', 'public.reset_code_hash(text)'])(
		'drops %s',
		async (fn) => {
			expect(await exists(`to_regprocedure('${fn}')::text`)).toBe(false);
		}
	);

	it('keeps public.is_gm()', async () => {
		expect(await exists(`to_regprocedure('public.is_gm()')::text`)).toBe(true);
	});
});
