import { describe, expect, it } from 'vitest';
import { onOtherClock, rentClock } from './rent-clock.ts';

describe('rentClock', () => {
	it('uses the real date outside a campaign or before the GM sets one', () => {
		expect(rentClock('2026-12-09', null)).toEqual({ today: '2026-12-09' });
	});
	it('uses the game date and day number in a campaign with a calendar', () => {
		expect(rentClock('2026-12-09', { start: '2045-03-01', today: '2045-03-12' })).toEqual({ today: '2045-03-12', game: { day: 12 } });
	});
});

describe('onOtherClock', () => {
	it('spots a paid-until date set on the other clock', () => {
		expect(onOtherClock('2027-01-09', '2045-03-12')).toBe(true);
		expect(onOtherClock('2045-04-12', '2045-03-12')).toBe(false);
		expect(onOtherClock(null, '2045-03-12')).toBe(false);
	});
});
