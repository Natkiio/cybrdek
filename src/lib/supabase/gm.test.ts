import { describe, expect, it, vi } from 'vitest';

type Listener = (event: string, session: { user: { id: string; email: string } } | null) => void;
let listener: Listener;

// Character sync has its own tests, and needs a browser.
vi.mock('#lib/sync/characters.svelte.ts', () => ({ setSyncUser: vi.fn(), syncCharacters: vi.fn() }));

vi.mock('./client.ts', () => ({
	supabase: () => ({
		auth: { onAuthStateChange: (fn: Listener) => (listener = fn) }
	})
}));

describe('GM session', () => {
	it('gets its role from the campaign gate, retains it on token refresh, and clears it on account change', async () => {
		const { gm, startGmSession } = await import('./gm.svelte.ts');
		startGmSession();
		const user = { id: 'alice', email: 'alice@example.com' };
		listener('SIGNED_IN', { user });
		expect(gm).toMatchObject({ ready: true, session: true, isGm: false });
		gm.isGm = true;
		listener('TOKEN_REFRESHED', { user });
		expect(gm.isGm).toBe(true);
		listener('SIGNED_IN', { user: { id: 'bob', email: 'bob@example.com' } });
		expect(gm.isGm).toBe(false);
		listener('SIGNED_OUT', null);
		expect(gm.userId).toBeNull();
	});
});
