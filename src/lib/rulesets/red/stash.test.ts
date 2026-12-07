import { describe, expect, it } from 'vitest';
import type { Character } from '#lib/engine/types.ts';
import { ebFromStash, ebToStash, readStashItem, stashProblem, withGear, withoutGear } from './stash.ts';
import type { GearItem } from './gear.ts';

const gun: GearItem = { id: 'g1', kind: 'weapon', name: 'Militech Avenger', damage: '3d6', rof: 2, magazine: 8, ammo: 3 };
const vest: GearItem = { id: 'a1', kind: 'armor', name: 'Kevlar', sp: 7, location: 'body', equipped: true, penalty: 0 };
const rook = (extra: Record<string, unknown> = {}): Character => ({
	id: 'c1', name: 'Rook', rulesetId: 'cyberpunk-red', stats: {}, skills: {}, extra: { eb: 1000, gear: [gun, vest], ...extra }
});

describe('eb to and from the stash', () => {
	it('moves cash and logs it on the sheet', () => {
		const out = ebToStash(rook(), 400, '2026-12-07');
		expect(out.ok && out.character.extra.eb).toBe(600);
		expect(out.ok && (out.character.extra.upkeep as { log: unknown[] }).log).toEqual([
			{ date: '2026-12-07', amount: -400, note: 'To party stash' }
		]);
		const back = ebFromStash(rook(), 250, '2026-12-07');
		expect(back.ok && back.character.extra.eb).toBe(1250);
	});

	it('refuses more than the sheet holds and non-whole amounts', () => {
		expect(ebToStash(rook(), 1001, '2026-12-07')).toEqual({ ok: false, reason: 'Only 1000 eb on hand.' });
		expect(ebToStash(rook(), 0, '2026-12-07').ok).toBe(false);
		expect(ebFromStash(rook(), 2.5, '2026-12-07').ok).toBe(false);
		expect(ebFromStash(rook(), -5, '2026-12-07').ok).toBe(false);
	});
});

describe('items to and from the stash', () => {
	it('keeps cyberdecks and nameless items out', () => {
		expect(stashProblem(gun)).toBeNull();
		expect(stashProblem({ ...gun, cyberdeck: {} as never })).toMatch(/cyberdeck/);
		expect(stashProblem({ ...gun, name: '  ' })).toMatch(/name/);
	});

	it('removes and adds sheet gear', () => {
		const out = withoutGear(rook(), 'g1');
		expect(out.ok && (out.character.extra.gear as GearItem[]).map((g) => g.id)).toEqual(['a1']);
		expect(withoutGear(rook(), 'gone').ok).toBe(false);
		expect((withGear(rook(), { ...gun, id: 'g2' }).extra.gear as GearItem[]).map((g) => g.id)).toEqual(['g1', 'a1', 'g2']);
	});

	it('reads an item back whole, with a new id, and armor unworn', () => {
		expect(readStashItem(gun, 'n1')).toEqual({ ...gun, id: 'n1' });
		expect(readStashItem(vest, 'n2')).toEqual({ ...vest, id: 'n2', equipped: false });
		expect(readStashItem({ kind: 'item', name: 'Corp ID card', quantity: 2 }, 'n3')).toEqual({ kind: 'item', name: 'Corp ID card', quantity: 2, id: 'n3' });
	});

	it('rejects damaged or hostile stash items', () => {
		for (const bad of [null, 'x', [], { kind: 'car', name: 'x' }, { kind: 'item', name: '' }, { kind: 'item', name: 'x', quantity: -1 },
			{ kind: 'weapon', name: 'x', damage: 'lots', rof: 1 }, { kind: 'armor', name: 'x', sp: 99, location: 'body' },
			{ kind: 'item', name: 'deck', cyberdeck: {} }, { kind: 'item', name: 'x', notes: 5 }]) {
			expect(readStashItem(bad, 'n')).toBeNull();
		}
	});
});
