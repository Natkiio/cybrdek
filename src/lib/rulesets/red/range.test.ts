import { describe, expect, it } from 'vitest';
import { METRES_PER_SQUARE, hasRange, rangeBand, rangeDv } from './range.ts';

describe('range bands', () => {
	it('puts the band edges in the lower band', () => {
		expect(rangeBand(0)).toBe(0);
		expect(rangeBand(6)).toBe(0);
		expect(rangeBand(7)).toBe(1);
		expect(rangeBand(800)).toBe(7);
		expect(rangeBand(801)).toBeNull();
	});

	it('uses 2 m a square, so 3 squares is still point blank and 4 is not', () => {
		expect(rangeBand(3 * METRES_PER_SQUARE)).toBe(0);
		expect(rangeBand(4 * METRES_PER_SQUARE)).toBe(1);
	});
});

describe('range DVs', () => {
	it('reads the single shot table', () => {
		expect(rangeDv('heavy-pistol', 4)).toBe(13);
		expect(rangeDv('heavy-pistol', 30)).toBe(25);
		expect(rangeDv('assault-rifle', 40)).toBe(13);
		expect(rangeDv('sniper-rifle', 80)).toBe(15);
		expect(rangeDv('rocket-launcher', 500)).toBe(30);
	});

	it("says a weapon can't reach where the table has N/A", () => {
		expect(rangeDv('medium-pistol', 300)).toBeNull();
		expect(rangeDv('bow', 250)).toBeNull();
		expect(rangeDv('assault-rifle', 900)).toBeNull();
	});

	it('has autofire only for SMGs and assault rifles, out to 100', () => {
		expect(rangeDv('smg', 10, 'autofire')).toBe(17);
		expect(rangeDv('assault-rifle', 14, 'autofire')).toBe(17); // the Core book's own worked example
		expect(rangeDv('assault-rifle', 150, 'autofire')).toBeNull();
		expect(hasRange('heavy-pistol', 'autofire')).toBe(false);
		expect(hasRange('heavy-smg', 'autofire')).toBe(true);
	});

	it('has no row for melee weapons', () => {
		expect(hasRange('heavy-melee')).toBe(false);
		expect(rangeDv('heavy-melee', 2)).toBeNull();
	});
});
