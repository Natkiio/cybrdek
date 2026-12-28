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

describe('cachedRentClock', () => {
	const store = new Map<string, string>();
	globalThis.localStorage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k)
	} as Storage;

	it('knows nothing for a character this account never looked up, even if another account did', async () => {
		const { cachedRentClock } = await import('./rent-clock.ts');
		store.set('cybrdek.character-campaign:other:kay', JSON.stringify('c1'));
		store.set('cybrdek.game-today:other:c1', JSON.stringify({ start: '2045-03-01', today: '2045-03-12' }));
		expect(cachedRentClock('kay', 'me', '2026-12-09')).toBeNull();
		expect(cachedRentClock('kay', 'other', '2026-12-09')).toEqual({ today: '2045-03-12', game: { day: 12 } });
	});

	it('uses real time when cached as outside a campaign, or signed out', async () => {
		const { cachedRentClock } = await import('./rent-clock.ts');
		store.set('cybrdek.character-campaign:me:solo', 'null');
		expect(cachedRentClock('solo', 'me', '2026-12-09')).toEqual({ today: '2026-12-09' });
		expect(cachedRentClock('anyone', null, '2026-12-09')).toEqual({ today: '2026-12-09' });
	});
});
