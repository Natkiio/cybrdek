import { describe, expect, it } from 'vitest';
import { nextSession, relativeLabel, tally, type Session } from './sessions.ts';

const session = (id: string, date: string): Session => ({ id, campaign_id: 'c', starts_at: date, note: '' });

describe('sessions', () => {
	it('picks the earliest session still within its six-hour window', () => {
		const now = Date.parse('2026-12-07T12:00:00Z');
		expect(nextSession([session('later', '2026-12-09T12:00:00Z'), session('active', '2026-12-07T07:00:00Z')], now)?.id).toBe('active');
		expect(nextSession([session('old', '2026-12-07T05:59:59Z')], now)).toBeNull();
	});
	it('labels today, active time and future days', () => {
		const now = new Date(2026, 11, 7, 12);
		expect(relativeLabel(new Date(2026, 11, 7, 19).toISOString(), now)).toBe('TODAY');
		expect(relativeLabel(new Date(2026, 11, 7, 11).toISOString(), now)).toBe('NOW');
		expect(relativeLabel(new Date(2026, 11, 12, 19).toISOString(), now)).toBe('IN 5 DAYS');
	});
	it('counts players and lists their names without counting the GM', () => {
		const members = [
			{ user_id: 'g', display_name: 'GM', role: 'gm' as const },
			{ user_id: 'a', display_name: 'Ace', role: 'player' as const },
			{ user_id: 'b', display_name: 'Bee', role: 'player' as const }
		];
		expect(tally(members, [{ session_id: 's', user_id: 'a', answer: 'in' }])).toEqual({
			counts: { in: 1, maybe: 0, out: 0, noAnswer: 1 },
			names: { in: ['Ace'], maybe: [], out: [], noAnswer: ['Bee'] }
		});
	});
});
