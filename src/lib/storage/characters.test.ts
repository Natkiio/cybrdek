import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '#lib/engine/types.ts';

let user: string | null = null;
vi.mock('#lib/supabase/local-account.ts', () => ({ localAccount: () => (user ? { id: user, email: null } : null) }));

const store = await import('./characters.ts');
const { default: Dexie } = await import('dexie');

const raw = async () => {
	const db = await new Dexie('cybrdek').open();
	const rows = await db.table('characters').toArray();
	db.close();
	return rows as (Character & Record<string, unknown>)[];
};
const sheet = (id: string, name = id): Character => ({ id, name, rulesetId: 'cyberpunk-red', stats: {}, skills: {}, extra: {} });
const names = async () => (await store.listCharacters()).map((c) => c.name).sort();
/** A device-only character, as made before an account was needed (#140). */
const legacy = async (id: string, name = id) => {
	const db = await new Dexie('cybrdek').open();
	await db.table('characters').put({ ...sheet(id, name), updatedAt: 1 });
	db.close();
};

beforeEach(async () => {
	user = null;
	const db = await new Dexie('cybrdek').open().catch(() => null);
	await db?.table('characters').clear();
	db?.close();
});

describe('whose characters show', () => {
	it('signed out: a new character needs an account, so nothing is saved', async () => {
		await expect(store.saveCharacter(sheet('a'))).rejects.toThrow(store.SIGN_IN_TO_SAVE);
		expect(await raw()).toEqual([]);
	});

	it('signed out: an older device-only character still opens and saves, with no sync fields', async () => {
		await legacy('a');
		await store.saveCharacter(sheet('a', 'Edited'));
		expect((await raw())[0].ownerId).toBeUndefined();
		expect(await store.getCharacter('a')).toEqual(sheet('a', 'Edited'));
	});

	it('signed in: a new character belongs to the account and waits to sync', async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a'));
		expect((await raw())[0]).toMatchObject({ ownerId: 'u1', dirty: true });
	});

	it("one account can't see another's, signed out or signed in", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('mine'));
		user = 'u2';
		expect(await names()).toEqual([]);
		expect(await store.getCharacter('mine')).toBeUndefined();
		user = null;
		expect(await names()).toEqual([]);
		user = 'u1';
		expect(await names()).toEqual(['mine']);
	});

	it("can't rename or delete another account's", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('mine'));
		user = 'u2';
		await store.renameCharacter('mine', 'Hacked');
		await store.deleteCharacter('mine');
		user = 'u1';
		expect(await names()).toEqual(['mine']);
	});
});

describe('signing in moves device-only characters into the account (#140)', () => {
	it('moves every one, ready to sync, and counts them', async () => {
		await legacy('old');
		await legacy('older');
		user = 'u1';
		expect(await store.adoptDeviceCharacters('u1')).toBe(2);
		expect(await raw()).toEqual(expect.arrayContaining([
			expect.objectContaining({ id: 'old', ownerId: 'u1', dirty: true }),
			expect.objectContaining({ id: 'older', ownerId: 'u1', dirty: true })
		]));
		expect(await store.listDeviceOnlyIds()).toEqual(new Set());
		expect(await store.pendingUploads('u1')).toBe(2);
	});

	it("never takes another account's characters", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('mine'));
		expect(await store.adoptDeviceCharacters('u2')).toBe(0);
		expect((await raw())[0].ownerId).toBe('u1');
	});

	it('does nothing once the account has changed mid-way', async () => {
		await legacy('old');
		expect(await store.adoptDeviceCharacters('u1', () => false)).toBe(0);
		expect((await raw())[0].ownerId).toBeUndefined();
	});

	it('signed in, saving an older device-only character puts it in the account', async () => {
		await legacy('old');
		user = 'u1';
		await store.saveCharacter(sheet('old', 'Renamed'));
		expect((await raw())[0]).toMatchObject({ ownerId: 'u1', dirty: true, name: 'Renamed' });
	});
});

describe('deleting', () => {
	it('device-only is removed at once', async () => {
		await legacy('a');
		await store.deleteCharacter('a');
		expect(await raw()).toEqual([]);
	});

	it('an account character becomes a hidden marker until the cloud knows', async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a'));
		await store.deleteCharacter('a');
		expect(await names()).toEqual([]);
		const [row] = await raw();
		expect(row).toMatchObject({ dirty: true });
		expect(row.deletedAt).toBeTypeOf('number');
		await store.markPushed('u1', 'a', row.rev as string, 5, () => true);
		expect(await raw()).toEqual([]);
	});
});

describe('sync bookkeeping', () => {
	it('an edit made during a push stays waiting to sync', async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a'));
		const sent = (await raw())[0].rev as string;
		await store.markPushed('u1', 'a', 'an older revision', 42, () => true);
		expect((await raw())[0]).toMatchObject({ dirty: true, remoteAt: 42 });
		await store.markPushed('u1', 'a', sent, 42, () => true);
		expect((await raw())[0]).toMatchObject({ dirty: false, remoteAt: 42 });
	});

	it("a pull won't overwrite an edit made after sync looked", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a', 'Fresh edit'));
		const remote = { id: 'a', data: {}, updated_at: 9, deleted_at: null };
		expect(await store.applyRemote('u1', remote, sheet('a', 'Cloud'), 'an older revision', () => true)).toBe(false);
		expect(await names()).toEqual(['Fresh edit']);
	});

	it('a pull keeps a device-only character with the same id, under a new id', async () => {
		await legacy('a', 'Device copy');
		user = 'u1';
		const remote = { id: 'a', data: {}, updated_at: 9, deleted_at: null };
		expect(await store.applyRemote('u1', remote, sheet('a', 'Cloud copy'), undefined, () => true)).toBe(true);
		expect(await names()).toEqual(['Cloud copy', 'Device copy']);
		expect((await store.getCharacter('a'))?.name).toBe('Cloud copy');
	});

	it("importing over another account's hidden copy keeps theirs", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a', 'Unsynced edit'));
		user = 'u2';
		await store.importCharacter(sheet('a', 'From a backup file'));
		expect(await names()).toEqual(['From a backup file']);
		user = 'u1';
		expect(await names()).toEqual(['Unsynced edit']);
	});

	it("an ordinary save never changes whose a character is, or its id (#228)", async () => {
		user = 'u1';
		await store.saveCharacter(sheet('a', 'Mine'));
		const before = await raw();
		for (user of ['u2', null]) {
			await expect(store.saveCharacter(sheet('a', 'Not theirs'))).rejects.toThrow(store.NOT_YOUR_CHARACTER);
		}
		expect(await raw()).toEqual(before);
	});

	it("a sheet left open can't save into the account that signed in since (#228)", async () => {
		// Its clean copy has been cleared, so only the page remembers whose it was.
		for (user of ['u2', null]) {
			await expect(store.saveCharacter(sheet('a'), 'u1')).rejects.toThrow(store.NOT_YOUR_CHARACTER);
		}
		expect(await raw()).toEqual([]);
		// Opened signed out (an older device-only one), then signed in: it joins the account.
		await legacy('old');
		user = 'u1';
		await store.saveCharacter(sheet('old', 'Edited'), null);
		expect((await raw())[0]).toMatchObject({ id: 'old', ownerId: 'u1', dirty: true });
	});

	it('forgetting other accounts keeps their unsynced edits', async () => {
		user = 'u1';
		await store.saveCharacter(sheet('unsynced'));
		await store.saveCharacter(sheet('synced'));
		const row = (await raw()).find((r) => r.id === 'synced')!;
		await store.markPushed('u1', 'synced', row.rev as string, 1, () => true);
		await store.forgetOtherAccounts(undefined);
		expect((await raw()).map((r) => r.id)).toEqual(['unsynced']);
	});
});
