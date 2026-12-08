// The party stash (#76), server side: reads go through row-level security and
// every change is one database function, which writes the ledger line too.
import { supabase } from '#lib/supabase/client.ts';
import { characterSync, syncCharacters } from '#lib/sync/characters.svelte.ts';

const TIMEOUT_MS = 10000;
export const LEDGER_SHOWN = 30;
export const POLL_MS = 30000;

export type LedgerAction = 'put_eb' | 'take_eb' | 'put_item' | 'take_item' | 'add_loot' | 'remove_item' | 'correct_eb' | 'buy';

export interface StashItem {
	id: string;
	name: string;
	item: unknown; // checked by readStashItem before it reaches a sheet
	addedAt: string;
}

export interface LedgerLine {
	id: number;
	actorName: string;
	characterName: string | null;
	action: LedgerAction;
	amount: number | null;
	itemName: string | null;
	note: string;
	createdAt: string;
}

export interface Stash {
	eb: number;
	items: StashItem[];
	ledger: LedgerLine[];
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Plain words for what the database refused. */
export function stashError(error: { code?: string; message?: string } | null): string {
	switch (error?.code) {
		case 'P0001': return 'The stash does not have that much eb.';
		case 'P0005': return 'Not enough eb on that sheet.';
		case 'P0002': return 'Someone already took that item.';
		case '42501': return error.message?.includes('GM') ? error.message + '.' : 'Only members of this campaign can use its stash.';
		case '22023': return (error.message ?? 'That was not accepted') + '.';
		case '23505': return 'That move already went through.';
		default: return 'The stash needs a connection. Try again.';
	}
}

export async function loadStash(campaignId: string): Promise<Result<Stash>> {
	const client = supabase();
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	const [pot, items, ledger] = await Promise.all([
		client.from('party_stash').select('eb').eq('campaign_id', campaignId).abortSignal(signal).maybeSingle(),
		client.from('party_stash_items').select('id, name, item, added_at').eq('campaign_id', campaignId)
			.order('added_at').abortSignal(signal),
		client.from('party_ledger').select('id, actor_name, character_name, action, amount, item_name, note, created_at')
			.eq('campaign_id', campaignId).order('id', { ascending: false }).limit(LEDGER_SHOWN).abortSignal(signal)
	]);
	if (pot.error || items.error || ledger.error) return { ok: false, error: 'The stash needs a connection.' };
	return {
		ok: true,
		value: {
			eb: Number(pot.data?.eb ?? 0),
			items: (items.data ?? []).map((row) => ({ id: row.id, name: row.name, item: row.item, addedAt: row.added_at })),
			ledger: (ledger.data ?? []).map((row) => ({
				id: Number(row.id),
				actorName: row.actor_name,
				characterName: row.character_name,
				action: row.action as LedgerAction,
				amount: row.amount === null ? null : Number(row.amount),
				itemName: row.item_name,
				note: row.note,
				createdAt: row.created_at
			}))
		}
	};
}

export const NO_REPLY = 'No reply, so that may or may not have gone through. Check the ledger: trying the same move again will not repeat it.';

/** A refusal from the database carries a SQLSTATE; anything else means we never heard back. */
const answered = (error: { code?: string }) => /^[0-9A-Z]{5}$/.test(error.code ?? '');

// Moves sent but not yet answered, by what they were, with the id they were
// sent under. Kept in localStorage so a reload doesn't forget them; a day later
// they are dropped.
const PENDING_KEY = 'cybrdek.stash-unanswered';
const PENDING_FOR_MS = 24 * 60 * 60 * 1000;
type Pending = Record<string, { op: string; at: number }>;

function readPending(): Pending {
	try {
		const all = JSON.parse(localStorage.getItem(PENDING_KEY) ?? '{}') as Pending;
		const now = Date.now();
		return Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v?.op === 'string' && now - v.at < PENDING_FOR_MS));
	} catch {
		return {};
	}
}

function writePending(change: (pending: Pending) => void) {
	try {
		const pending = readPending();
		change(pending);
		localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
	} catch {
		// No storage (private window): retries still work until the page reloads.
	}
}

const unanswered = new Map<string, string>();

/**
 * Sends a move with an operation id. The id is remembered before sending and
 * forgotten once the database answers, so the same move tried again after a
 * lost reply (even after a reload) reuses it, and the database does it at most once.
 */
export async function call<T>(fn: string, args: Record<string, unknown>, explain = stashError): Promise<Result<T>> {
	const key = fn + JSON.stringify(args);
	const op = unanswered.get(key) ?? readPending()[key]?.op ?? crypto.randomUUID();
	unanswered.set(key, op);
	writePending((p) => { p[key] = { op, at: p[key]?.at ?? Date.now() }; });
	const { data, error } = await supabase().rpc(fn, { ...args, op }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	if (error && !answered(error)) return { ok: false, error: NO_REPLY };
	unanswered.delete(key);
	writePending((p) => { delete p[key]; });
	return error ? { ok: false, error: explain(error) } : { ok: true, value: data as T };
}

export const STILL_UPLOADING = 'Your sheet has changes still uploading. Try again when it says SYNCED.';

/**
 * A move that changes a sheet in the cloud (#76, #77). The device's edits go
 * up first, so none are lost, and the result comes down after, whatever the
 * reply was: a lost reply is put right by the sync, not by hand.
 */
export async function throughCloud<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
	await syncCharacters();
	if (characterSync.pending > 0) return { ok: false, error: STILL_UPLOADING };
	try {
		return await work();
	} finally {
		await syncCharacters();
	}
}

/** + puts eb in from the sheet, - takes it onto the sheet. Returns the stash's new total. */
export const moveEb = (campaignId: string, characterId: string, amount: number, note: string, today: string) =>
	call<number>('stash_move_eb', { campaign: campaignId, character_id: characterId, amount, note, today });

/** Moves one item, by its gear id, from the sheet into the stash. */
export const putItem = (campaignId: string, characterId: string, gearId: string) =>
	call<string>('stash_put_item', { campaign: campaignId, character_id: characterId, gear_id: gearId });

/** Loot found in play: a plain named item, from no sheet. */
export const addLoot = (campaignId: string, name: string, quantity: number) =>
	call<string>('stash_add_loot', { campaign: campaignId, item_name: name, quantity });

/** Moves a stash item onto the sheet. */
export const takeItem = (campaignId: string, characterId: string, stashItemId: string) =>
	call<null>('stash_take_item', { campaign: campaignId, character_id: characterId, stash_item: stashItemId });

export const removeItem = (campaignId: string, stashItemId: string, note: string) =>
	call<null>('stash_remove_item', { campaign: campaignId, stash_item: stashItemId, note });

export const correctEb = (campaignId: string, total: number, note: string) =>
	call<number>('stash_correct_eb', { campaign: campaignId, total, note });

/** Call `refresh` whenever the stash may have changed. Returns a stop function. */
export function watchStash(campaignId: string, refresh: () => void): () => void {
	const client = supabase();
	const channel = client
		.channel(`stash:${campaignId}`)
		.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'party_ledger', filter: `campaign_id=eq.${campaignId}` }, () => refresh())
		.subscribe((status) => {
			if (status === 'SUBSCRIBED') refresh();
		});
	// Load now, not only once Realtime connects (it may never), and poll slowly
	// as a fallback, like the GM dashboard does.
	refresh();
	const poll = setInterval(() => {
		if (document.visibilityState === 'visible') refresh();
	}, POLL_MS);
	const onVisible = () => {
		if (document.visibilityState === 'visible') refresh();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearInterval(poll);
		document.removeEventListener('visibilitychange', onVisible);
		void client.removeChannel(channel);
	};
}

/** One ledger line as the page reads it: "TOOK 500 eb", "PUT IN Militech Avenger". */
export function describe(line: LedgerLine): string {
	const eb = (n: number | null) => `${Math.abs(n ?? 0).toLocaleString('en')} eb`;
	switch (line.action) {
		case 'put_eb': return `PUT IN ${eb(line.amount)}`;
		case 'take_eb': return `TOOK ${eb(line.amount)}`;
		case 'put_item': return `PUT IN ${line.itemName}`;
		case 'take_item': return `TOOK ${line.itemName}`;
		case 'add_loot': return `ADDED LOOT ${line.itemName}`;
		case 'remove_item': return `REMOVED ${line.itemName}`;
		case 'buy': return `BOUGHT ${line.itemName} · ${eb(line.amount)}`;
		case 'correct_eb': return `CORRECTED eb ${(line.amount ?? 0) >= 0 ? '+' : '−'}${eb(line.amount)}`;
	}
}
