import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Signing out while another tab logs in, or with no storage (#228, Codex's review).
const fake = vi.hoisted(() => ({
	listener: (_event: string, _session: unknown) => {},
	signOut: vi.fn(async () => {}),
	revoke: vi.fn(async () => {}),
	whileClearing: () => {}
}));
vi.mock('#lib/sync/characters.svelte.ts', () => ({ setSyncUser: vi.fn(), syncCharacters: async () => {} }));
vi.mock('#lib/map/campaign-maps.ts', () => ({ setMapViewer: vi.fn(), clearMapCaches: async () => fake.whileClearing() }));
vi.mock('./client.ts', () => ({
	supabase: () => ({
		auth: {
			onAuthStateChange: (fn: typeof fake.listener) => (fake.listener = fn),
			signOut: fake.signOut,
			admin: { signOut: fake.revoke }
		}
	})
}));

const login = (id: string) => ({ access_token: `token-${id}`, refresh_token: 'r', expires_at: 1, user: { id, email: `${id}@example.com` } });
const items = new Map<string, string>();

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers();
	vi.clearAllMocks();
	fake.whileClearing = () => {};
	items.clear();
	vi.stubGlobal('localStorage', {
		length: 0,
		key: () => null,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key)
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function signedInAs(id: string) {
	const { LOGIN_KEY } = await import('./local-account.ts');
	const app = await import('./gm.svelte.ts');
	items.set(LOGIN_KEY, JSON.stringify(login(id)));
	app.startGmSession();
	fake.listener('SIGNED_IN', login(id));
	return { ...app, LOGIN_KEY };
}

it('leaves alone an account that logged in from another tab while caches were clearing', async () => {
	const { signOut, LOGIN_KEY } = await signedInAs('a');
	fake.whileClearing = () => void items.set(LOGIN_KEY, JSON.stringify(login('b')));
	await signOut();
	expect(JSON.parse(items.get(LOGIN_KEY)!).user.id).toBe('b');
	expect(fake.signOut).not.toHaveBeenCalled(); // it would end b's login
	expect(fake.revoke).toHaveBeenCalledExactlyOnceWith('token-a');
});

it('with localStorage blocked and no answer from the server, still signs out here', async () => {
	vi.stubGlobal('localStorage', { length: 0, key: () => null, setItem: () => { throw new Error('blocked'); }, getItem: () => { throw new Error('blocked'); } });
	const { gm, startGmSession, signOut } = await import('./gm.svelte.ts');
	startGmSession();
	fake.listener('SIGNED_IN', login('a'));
	expect(gm).toMatchObject({ userId: 'a', login: 'confirmed' });
	fake.signOut.mockReturnValue(new Promise(() => {}));
	const done = signOut();
	await vi.runAllTimersAsync();
	await done;
	expect(gm.userId).toBeNull();
});

it('a stored login is known at once, but only good for the cloud once confirmed', async () => {
	const { LOGIN_KEY } = await import('./local-account.ts');
	const { gm, startGmSession } = await import('./gm.svelte.ts');
	items.set(LOGIN_KEY, JSON.stringify(login('a')));
	startGmSession();
	expect(gm).toMatchObject({ userId: 'a', session: true, ready: false, login: 'checking' });
	fake.listener('INITIAL_SESSION', null); // couldn't reach the server
	expect(gm).toMatchObject({ userId: 'a', ready: true, login: 'unreachable' });
	fake.listener('TOKEN_REFRESHED', login('a'));
	expect(gm.login).toBe('confirmed');
	fake.listener('INITIAL_SESSION', null);
	expect(gm.login).toBe('confirmed');
});
