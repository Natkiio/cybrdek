import { describe, expect, it } from 'vitest';
import { buyError, stockItem, stockProblem } from './shop.ts';

describe('stock items', () => {
	it('builds weapons, armor and plain items without an id', () => {
		expect(stockItem('weapon:heavy-pistol', 'Militech Avenger')).toEqual({
			kind: 'weapon', name: 'Militech Avenger', weaponType: 'heavy-pistol', skill: 'handgun', damage: '3d6', rof: 2, magazine: 8, ammo: 8
		});
		expect(stockItem('armor:kevlar', '', 'head')).toMatchObject({ kind: 'armor', name: 'Kevlar', sp: 7, location: 'head' });
		expect(stockItem('item', ' Medtech bag ')).toEqual({ kind: 'item', name: 'Medtech bag' });
	});

	it('refuses unknown presets and bad names', () => {
		expect(stockItem('weapon:railgun' as never, 'X')).toBeNull();
		expect(stockItem('item', '  ')).toBeNull();
		expect(stockItem('item', 'x'.repeat(81))).toBeNull();
	});
});

it('checks prices and quantities', () => {
	expect(stockProblem(100, null)).toBeNull();
	expect(stockProblem(0, 0)).toBeNull();
	expect(stockProblem(null, 1)).toMatch(/price/);
	expect(stockProblem(-1, 1)).toMatch(/price/);
	expect(stockProblem(10.5, 1)).toMatch(/price/);
	expect(stockProblem(10, -1)).toMatch(/Quantity/);
	expect(stockProblem(10, 10000)).toMatch(/Quantity/);
});

it('explains refusals in plain words', () => {
	expect(buyError({ code: 'P0003' })).toBe('The shop is closed.');
	expect(buyError({ code: '42501', message: 'Put that character in this campaign first' })).toBe('Put that character in this campaign first.');
	expect(buyError(null)).toMatch(/connection/);
});
