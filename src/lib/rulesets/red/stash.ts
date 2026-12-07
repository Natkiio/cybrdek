// The party stash (#76), sheet side: what a character's sheet looks like after
// moving eb or an item to or from the stash. The database does the stash side;
// these are pure so they can be tested without it.
import type { Character } from '#lib/engine/types.ts';
import { validArmorState } from './armor.ts';
import { gearOf, validateGear, type GearItem } from './gear.ts';
import { changeCash, ebOf, upkeepOf } from './upkeep.ts';

export const MAX_ITEM_NAME = 80;

export type SheetResult = { ok: true; character: Character } | { ok: false; reason: string };

/** Why an item can't go in the stash, or null if it can. */
export function stashProblem(item: GearItem): string | null {
	if (item.cyberdeck) return 'A cyberdeck stays with its runner.';
	if (!item.name.trim()) return 'Give the item a name first.';
	if (item.name.trim().length > MAX_ITEM_NAME) return `Shorten its name to ${MAX_ITEM_NAME} characters.`;
	return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * An item coming out of the stash, checked like an import: someone else put it
 * there. It gets a fresh id, and armor arrives unworn so SP doesn't change by itself.
 */
export function readStashItem(raw: unknown, id: string): GearItem | null {
	if (!isObject(raw) || 'cyberdeck' in raw) return null;
	if (raw.kind !== 'weapon' && raw.kind !== 'armor' && raw.kind !== 'item') return null;
	if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > MAX_ITEM_NAME) return null;
	if (raw.notes !== undefined && typeof raw.notes !== 'string') return null;
	const item = { ...raw, id } as unknown as GearItem;
	if (item.kind === 'armor') {
		item.equipped = false;
		if (!validArmorState(item as unknown as Record<string, unknown>)) return null;
	}
	if (item.kind === 'item' && item.quantity !== undefined && (!Number.isInteger(item.quantity) || item.quantity < 0)) return null;
	return validateGear(item).length ? null : item;
}

function withExtra(character: Character, extra: Record<string, unknown>): Character {
	return { ...character, extra: { ...character.extra, ...extra } };
}

function cash(character: Character, amount: number, note: string, today: string): SheetResult {
	const result = changeCash(ebOf(character.extra), upkeepOf(character.extra), amount, note, today);
	return result.ok ? { ok: true, character: withExtra(character, { eb: result.eb, upkeep: result.upkeep }) } : result;
}

/** Take eb off the sheet to put in the stash. */
export const ebToStash = (character: Character, amount: number, today: string) =>
	Number.isSafeInteger(amount) && amount > 0
		? cash(character, -amount, 'To party stash', today)
		: ({ ok: false, reason: 'Enter a whole amount of eb.' } as const);

/** Add eb taken from the stash to the sheet. */
export const ebFromStash = (character: Character, amount: number, today: string) =>
	Number.isSafeInteger(amount) && amount > 0
		? cash(character, amount, 'From party stash', today)
		: ({ ok: false, reason: 'Enter a whole amount of eb.' } as const);

/** The sheet without the item that went into the stash. */
export function withoutGear(character: Character, id: string): SheetResult {
	const gear = gearOf(character.extra);
	if (!gear.some((g) => g.id === id)) return { ok: false, reason: 'That item is no longer on the sheet.' };
	return { ok: true, character: withExtra(character, { gear: gear.filter((g) => g.id !== id) }) };
}

/** The sheet with an item from the stash added. */
export function withGear(character: Character, item: GearItem): Character {
	return withExtra(character, { gear: [...gearOf(character.extra), item] });
}
