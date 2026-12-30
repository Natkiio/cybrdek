// Keeps a signed-in player's characters in step with the cloud (SY-1, #52).
// The cloud is where an account's characters are kept (#140); the device keeps
// a working copy, so the sheet works offline at the table and edits queue.
// `characterSync` is a shared reactive object, like `gm`.

import type { Character } from '#lib/engine/types.ts';
import { exportCharacter, parseCharacterFile } from '#lib/storage/backup.ts';
import {
	adoptDeviceCharacters,
	applyRemote,
	dropRow,
	forgetOtherAccounts,
	markPushed,
	onCharacterChange,
	pendingUploads,
	rowToPush,
	syncRows
} from '#lib/storage/characters.ts';
import { supabase } from '#lib/supabase/client.ts';
import { planSync, type RemoteRow } from './plan.ts';

const TIMEOUT_MS = 10000;
const SAVE_DELAY_MS = 1500;
const isOffline = () => navigator.onLine === false;

export const characterSync = $state({
	status: 'off' as 'off' | 'syncing' | 'synced' | 'offline' | 'error',
	message: '',
	adopted: 0, // device-only characters the last sign-in moved into the account
	pending: 0, // changes on this device the cloud hasn't got yet
	revision: 0 // goes up when the cloud changed characters on this device
});

/** How sure we are of the login: Supabase has confirmed it, is still checking the
 *  stored one, or couldn't reach the server to renew it. */
export type LoginState = 'confirmed' | 'checking' | 'unreachable';

let user: string | undefined;
let login: LoginState = 'checking';
// Goes up whenever the signed-in account changes. Work started for an older
// generation stops at its next step and writes nothing.
let generation = 0;
let active: Promise<void> | undefined; // the sync running now, if any
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

/** Thrown when the account changed mid-sync: the old run just stops. */
class Superseded extends Error {}

/** A cloud row is only used if it's a character the app can really open. */
function validated(row: RemoteRow): Character | undefined {
	try {
		const result = parseCharacterFile(exportCharacter(row.data as Character));
		return result.ok && result.character.id === row.id ? result.character : undefined;
	} catch {
		return undefined;
	}
}

type Pass = { retry: boolean };

/**
 * One sync for `account`. Both cloud calls name the account, and the server
 * refuses them if the session is someone else's (the session can change
 * before we hear about it). Every device write also rechecks `current`.
 */
async function syncOnce(account: string, current: () => boolean): Promise<Pass> {
	const { data, error } = await supabase()
		.rpc('my_characters', { owner: account })
		.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	if (!current()) throw new Superseded();
	if (error || !data) throw new Error(error?.message ?? 'No reply from the cloud.');

	const local = await syncRows(account);
	if (!current()) throw new Superseded();
	const seen = new Map(local.map((row) => [row.id, row.rev]));
	const plan = planSync(local, data as RemoteRow[]);
	let changed = false;
	let skipped = 0;
	let retry = false;

	for (const row of plan.pull) {
		const character = validated(row);
		if (!character) skipped++;
		else if (await applyRemote(account, row, character, seen.get(row.id), current)) changed = true;
		else retry = true; // edited here meanwhile: plan again
	}
	for (const id of plan.drop) {
		if (await dropRow(account, id, seen.get(id), current)) changed = true;
		else retry = true;
	}
	for (const { id, savedAt } of plan.push) {
		const sentRev = seen.get(id);
		const row = await rowToPush(account, id, sentRev);
		if (!current()) throw new Superseded();
		if (!row) {
			retry = true; // changed since the plan: its new time decides, next pass
			continue;
		}
		const { data: stored, error: saveError } = await supabase()
			.rpc('save_character', {
				owner: account,
				character_id: id,
				character_data: row.data,
				saved_at: savedAt,
				removed_at: row.deletedAt ?? null
			})
			.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
		if (!current()) throw new Superseded();
		if (saveError) throw new Error(saveError.message);
		if (typeof stored === 'number') await markPushed(account, id, sentRev, stored, current);
		else retry = true; // a newer save got there first: the next pass brings it down
	}

	if (!current()) throw new Superseded();
	if (changed) characterSync.revision++;
	characterSync.message = skipped ? `${skipped} saved character${skipped === 1 ? '' : 's'} could not be read.` : '';
	return { retry };
}

const MAX_PASSES = 3;

/**
 * Run a sync now and resolve when this device is up to date: if one is
 * already running, the returned promise waits for it and for one more pass,
 * so a character saved just before the call has gone up when it resolves.
 */
export function syncCharacters(): Promise<void> {
	if (active) {
		again = true;
		return active;
	}
	active = (async () => {
		try {
			do again = false;
			while ((await runSync()) || again);
		} finally {
			active = undefined;
		}
	})();
	return active;
}

/** One sync for whoever is signed in. True if the account changed during it. */
async function runSync(): Promise<boolean> {
	const account = user;
	const mine = generation;
	const current = () => mine === generation;
	if (!account) {
		characterSync.status = 'off';
		characterSync.pending = 0;
		return false;
	}
	// Only a confirmed login may use the cloud or take in device-only characters.
	// Until then edits just wait here, counted (#228).
	if (login !== 'confirmed') {
		characterSync.status = login === 'unreachable' || isOffline() ? 'offline' : 'syncing';
		await countPending(account, current);
		return !current();
	}
	// Older device-only characters join the account first, offline too, so they queue (#140).
	const moved = await adoptDeviceCharacters(account, current);
	if (!current()) return true;
	if (moved) {
		characterSync.adopted += moved;
		characterSync.revision++;
	}
	if (isOffline()) {
		characterSync.status = 'offline';
		await countPending(account, current);
		return !current();
	}
	characterSync.status = 'syncing';
	try {
		// A lost race or an edit mid-sync: plan again with what's there now.
		for (let pass = 1; (await syncOnce(account, current)).retry && pass < MAX_PASSES; pass++);
		if (current()) characterSync.status = 'synced';
	} catch (e) {
		if (current() && !(e instanceof Superseded)) {
			characterSync.status = isOffline() ? 'offline' : 'error';
			characterSync.message = e instanceof Error ? e.message : String(e);
		}
	}
	await countPending(account, current);
	return !current();
}

async function countPending(account: string, current: () => boolean) {
	const pending = await pendingUploads(account);
	if (current()) characterSync.pending = pending;
}

function schedule(delay: number) {
	clearTimeout(timer);
	timer = setTimeout(() => void syncCharacters(), delay);
}

/**
 * Called whenever the signed-in account changes, or its login is confirmed. It runs inside Supabase's auth
 * callback, where awaiting Supabase can deadlock, so the work starts on a timer.
 */
export function setSyncUser(next: string | undefined, state: LoginState = 'confirmed') {
	if (listening && next === user) {
		// The same person. Once confirmed, a login stays so (e.g. a token refresh).
		if (login === 'confirmed' || login === state) return;
		login = state;
		const mine = generation;
		const current = () => mine === generation;
		setTimeout(() => {
			if (!current()) return;
			if (state !== 'confirmed') return void syncCharacters();
			void forgetOtherAccounts(next, current).then(() => {
				if (current()) return syncCharacters();
			});
		}, 0);
		return;
	}
	user = next;
	login = state;
	const mine = ++generation;
	const current = () => mine === generation;
	if (!listening) {
		listening = true;
		onCharacterChange(() => schedule(SAVE_DELAY_MS));
		window.addEventListener('online', () => schedule(0));
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') schedule(0);
		});
	}
	characterSync.status = next ? 'syncing' : 'off';
	characterSync.message = '';
	characterSync.adopted = 0;
	characterSync.pending = 0;
	setTimeout(() => {
		if (!current()) return; // the account changed again before this ran
		// Clearing other accounts' copies waits for a confirmed login, or none at all.
		const tidied = next && state !== 'confirmed' ? Promise.resolve() : forgetOtherAccounts(next, current);
		void tidied.then(() => {
			if (!current()) return;
			characterSync.revision++;
			// Confirmed meanwhile? That runs its own sync: one is enough.
			if (login === state) return syncCharacters();
		});
	}, 0);
}
