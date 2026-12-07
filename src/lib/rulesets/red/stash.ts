// The party stash (#76), sheet side. The database moves items and eb and
// changes the sheet in the cloud; this only decides what the picker offers.
import type { GearItem } from './gear.ts';

export const MAX_ITEM_NAME = 80;

/** Why an item can't go in the stash, or null if it can. The server checks again. */
export function stashProblem(item: GearItem): string | null {
	if (item.cyberdeck) return 'A cyberdeck stays with its runner.';
	if (!item.name.trim()) return 'Give the item a name first.';
	if (item.name.trim().length > MAX_ITEM_NAME) return `Shorten its name to ${MAX_ITEM_NAME} characters.`;
	return null;
}
