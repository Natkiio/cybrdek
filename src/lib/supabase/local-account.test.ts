import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const memory = () => {
	const items = new Map<string, string>();
	return {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key)
	};
};
const login = { access_token: 't', refresh_token: 'r', expires_at: 1, user: { id: 'u1', email: 'a@example.com' } };
const load = () => import('./local-account.ts');

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('localStorage', memory());
});
afterEach(() => vi.unstubAllGlobals());

it('an expired login still says whose device copies these are', async () => {
	const { LOGIN_KEY, localAccount } = await load();
	localStorage.setItem(LOGIN_KEY, JSON.stringify(login));
	expect(localAccount()).toEqual({ id: 'u1', email: 'a@example.com' });
});

it('no login, or a damaged one, is signed out, whatever Supabase said earlier', async () => {
	const { LOGIN_KEY, localAccount, reportAccount } = await load();
	reportAccount({ id: 'u1', email: null });
	expect(localAccount()).toBeNull();
	for (const bad of ['{', 'null', '"x"', JSON.stringify({ ...login, refresh_token: undefined }), JSON.stringify({ ...login, user: {} })]) {
		localStorage.setItem(LOGIN_KEY, bad);
		expect(localAccount()).toBeNull();
	}
});

it('forgetting the login removes it and hands back its token', async () => {
	const { LOGIN_KEY, forgetLogin, localAccount } = await load();
	localStorage.setItem(LOGIN_KEY, JSON.stringify(login));
	expect(forgetLogin()).toBe('t');
	expect(localAccount()).toBeNull();
	expect(forgetLogin()).toBeNull();
});

it('with localStorage blocked, goes by the last account Supabase reported', async () => {
	vi.stubGlobal('localStorage', { ...memory(), setItem: () => { throw new Error('blocked'); } });
	const { localAccount, reportAccount } = await load();
	expect(localAccount()).toBeNull();
	reportAccount({ id: 'u1', email: null });
	expect(localAccount()?.id).toBe('u1');
});
