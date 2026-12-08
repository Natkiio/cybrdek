import { describe, expect, it } from 'vitest';
import { appendLoreLink, chronological, formatSessionDate, localToday, validateRecap, type Recap } from './logic.ts';

const recap = (id: string, session_date: string, created_at: string): Recap => ({
	id, campaign_id: 'c', author: 'gm', session_date, title: id, body: '', created_at, updated_at: created_at
});

describe('validateRecap', () => {
	const ok = { title: 'Session 1', body: 'We met a fixer.', session_date: '2026-12-05' };
	it('accepts a short recap', () => expect(validateRecap(ok)).toBeNull());
	it('needs a title', () => expect(validateRecap({ ...ok, title: '  ' })).toMatch(/title/));
	it('keeps the title and body short', () => {
		expect(validateRecap({ ...ok, title: 'x'.repeat(121) })).toMatch(/title/);
		expect(validateRecap({ ...ok, body: 'x'.repeat(4001) })).toMatch(/recap/);
		expect(validateRecap({ ...ok, body: 'x'.repeat(4000) })).toBeNull();
	});
	it('needs a real session date', () => {
		expect(validateRecap({ ...ok, session_date: '' })).toMatch(/date/);
		expect(validateRecap({ ...ok, session_date: '2026-13-45' })).toMatch(/date/);
	});
});

describe('chronological', () => {
	it('orders by session date, then by when the recap was written', () => {
		const list = [
			recap('c', '2026-12-05', '2026-12-06T10:00:00Z'),
			recap('a', '2026-11-28', '2026-12-07T10:00:00Z'),
			recap('b', '2026-12-05', '2026-12-05T22:00:00Z')
		];
		expect(chronological(list).map((r) => r.id)).toEqual(['a', 'b', 'c']);
		expect(list.map((r) => r.id)).toEqual(['c', 'a', 'b']); // input untouched
	});
});

describe('dates', () => {
	it('uses the local day, not UTC', () => expect(localToday(new Date(2026, 0, 3, 23, 30))).toBe('2026-01-03'));
	it('formats a session date without shifting it', () => expect(formatSessionDate('2026-12-05', 'en-GB')).toBe('5 Dec 2026'));
	it('leaves an unreadable date as it is', () => expect(formatSessionDate('soon')).toBe('soon'));
});

describe('appendLoreLink', () => {
	it('adds a wiki link after a space', () => expect(appendLoreLink('We met', "Topaz's Bar")).toBe("We met [[Topaz's Bar]]"));
	it('starts an empty body with the link', () => expect(appendLoreLink('', 'Akiba')).toBe('[[Akiba]]'));
	it('strips characters that would break the link', () => expect(appendLoreLink('x\n', 'A|B]]')).toBe('x\n[[AB]]'));
});
