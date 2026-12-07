// The Night Market (#77): stock on a GM shop pin, and buying from it. The
// database checks everything (visibility, open/closed, price, cash); this file
// only asks it and builds the stock items the GM adds.
import { supabase } from '#lib/supabase/client.ts';
import {
	ARMOR_TYPES, WEAPON_TYPES, armorFromType, validateGear, weaponFromType, type ArmorLocation, type GearItem
} from '#lib/rulesets/red/gear.ts';

const TIMEOUT_MS = 10000;
export const MAX_PRICE = 1_000_000_000;
export const MAX_QUANTITY = 9999;

export interface StockLine {
	id: string;
	name: string;
	price: number;
	quantity: number | null; // null: unlimited
	item: Record<string, unknown>;
}

/** What a stock line starts from: a weapon or armor preset, or a plain item. */
export type Preset = `weapon:${string}` | `armor:${string}` | 'item';

export const PRESETS: { group: string; options: { value: Preset; label: string }[] }[] = [
	{ group: 'Weapons', options: WEAPON_TYPES.map((t) => ({ value: `weapon:${t.id}` as Preset, label: t.name })) },
	{ group: 'Armor', options: ARMOR_TYPES.map((t) => ({ value: `armor:${t.id}` as Preset, label: t.name })) },
	{ group: 'Other', options: [{ value: 'item', label: 'Plain item' }] }
];

/** The item a buyer gets, without an id (the server gives each sale its own). */
export function stockItem(preset: Preset, name: string, location: ArmorLocation = 'body'): Omit<GearItem, 'id'> | null {
	const label = name.trim();
	let item: GearItem | null = null;
	if (preset === 'item') item = { id: '', kind: 'item', name: label };
	else if (preset.startsWith('weapon:')) {
		const type = WEAPON_TYPES.find((t) => `weapon:${t.id}` === preset);
		if (type) item = weaponFromType(type, '', label || type.name);
	} else {
		const type = ARMOR_TYPES.find((t) => `armor:${t.id}` === preset);
		if (type) item = { ...armorFromType(type, '', location), name: label || type.name };
	}
	if (!item || !item.name.trim() || item.name.trim().length > 80 || validateGear(item).length) return null;
	const { id: _id, ...rest } = item;
	return rest;
}

/** Why a price or quantity won't do, or null. */
export function stockProblem(price: number | null, quantity: number | null): string | null {
	if (price === null || !Number.isInteger(price) || price < 0 || price > MAX_PRICE) return 'Enter a whole price in eb.';
	if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY))
		return `Quantity is a whole number up to ${MAX_QUANTITY}, or blank for unlimited.`;
	return null;
}

/** Plain words for what the database refused a buyer. */
export function buyError(error: { code?: string; message?: string } | null): string {
	switch (error?.code) {
		case 'P0001': return 'Not enough eb on that sheet.';
		case 'P0002': return 'That is no longer for sale.';
		case 'P0003': return 'The shop is closed.';
		case 'P0004': return 'Sold out.';
		case '42501': return error.message?.includes('campaign') ? `${error.message}.` : 'That character can’t buy here.';
		default: return 'Buying needs a connection. Try again.';
	}
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export async function loadShop(pinId: string): Promise<Result<{ open: boolean; stock: StockLine[] }>> {
	const client = supabase();
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	const [pin, stock] = await Promise.all([
		client.from('map_pins').select('shop_open').eq('id', pinId).abortSignal(signal).maybeSingle(),
		client.from('shop_stock').select('id, name, price, quantity, item').eq('pin_id', pinId).order('created_at').abortSignal(signal)
	]);
	if (pin.error || stock.error || !pin.data) return { ok: false, error: 'The shop needs a connection.' };
	return {
		ok: true,
		value: {
			open: pin.data.shop_open === true,
			stock: (stock.data ?? []).map((row) => ({
				id: row.id, name: row.name, price: Number(row.price),
				quantity: row.quantity === null ? null : Number(row.quantity), item: row.item ?? {}
			}))
		}
	};
}

const done = (error: unknown, fallback: string): string | null => (error ? fallback : null);

export async function setShopOpen(pinId: string, open: boolean): Promise<string | null> {
	const { error } = await supabase().from('map_pins').update({ shop_open: open }).eq('id', pinId);
	return done(error, 'Could not change the sign. Check your connection.');
}

export async function addStock(campaignId: string, pinId: string, item: Omit<GearItem, 'id'>, price: number, quantity: number | null) {
	const { error } = await supabase().from('shop_stock')
		.insert({ campaign_id: campaignId, pin_id: pinId, name: item.name.trim(), price, quantity, item });
	return done(error, 'Could not add that. Check your connection.');
}

export async function updateStock(id: string, price: number, quantity: number | null) {
	const { error } = await supabase().from('shop_stock').update({ price, quantity }).eq('id', id);
	return done(error, 'Could not save that. Check your connection.');
}

export async function removeStock(id: string) {
	const { error } = await supabase().from('shop_stock').delete().eq('id', id);
	return done(error, 'Could not remove that. Check your connection.');
}

/** One sale. The server takes the price off the character in the cloud. */
export async function buy(stockId: string, characterId: string, today: string): Promise<Result<number>> {
	const { data, error } = await supabase().rpc('buy_from_shop', { stock: stockId, character_id: characterId, today })
		.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	return error ? { ok: false, error: buyError(error) } : { ok: true, value: Number(data) };
}
