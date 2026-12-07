// The party stash (#76), server side: reads go through row-level security and
// every change is one database function, which writes the ledger line too.
import { supabase } from '#lib/supabase/client.ts';

const TIMEOUT_MS = 10000;
export const LEDGER_SHOWN = 30;
export const POLL_MS = 30000;

export type LedgerAction = 'put_eb' | 'take_eb' | 'put_item' | 'take_item' | 'add_loot' | 'remove_item' | 'correct_eb';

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
		case 'P0002': return 'Someone already took that item.';
		case '42501': return error.message?.includes('GM') ? error.message + '.' : 'Only members of this campaign can use its stash.';
		case '22023': return (error.message ?? 'That was not accepted') + '.';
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

async function call<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
	const { data, error } = await supabase().rpc(fn, args).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	return error ? { ok: false, error: stashError(error) } : { ok: true, value: data as T };
}

/** + puts eb in, - takes it out. Returns the new total. */
export const moveEb = (campaignId: string, amount: number, characterName: string, note = '') =>
	call<number>('stash_move_eb', { campaign: campaignId, amount, character_name: characterName, note });

/** A sheet item (with a character) or loot (without). */
export const putItem = (campaignId: string, item: object, characterName: string | null) =>
	call<string>('stash_put_item', { campaign: campaignId, item, character_name: characterName });

/** Returns the item as it was stored. */
export const takeItem = (campaignId: string, stashItemId: string, characterName: string) =>
	call<unknown>('stash_take_item', { campaign: campaignId, stash_item: stashItemId, character_name: characterName });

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
		case 'correct_eb': return `CORRECTED eb ${(line.amount ?? 0) >= 0 ? '+' : '−'}${eb(line.amount)}`;
	}
}
