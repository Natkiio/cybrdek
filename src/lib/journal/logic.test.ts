import { describe, expect, it } from 'vitest';
import { filterCampaign, newestFirst, validateEntry, type JournalEntry } from './logic.ts';

const entry = (id: string, created_at: string, campaign_id: string | null): JournalEntry => ({
	id, created_at, campaign_id, owner: 'player', title: id, body: '', updated_at: created_at, shared_with_gm: false
});

describe('journal entry logic', () => {
	it('validates the database length limits before saving', () => {
		expect(validateEntry(' ', '')).toMatch(/title/);
		expect(validateEntry('x'.repeat(121), '')).toMatch(/120/);
		expect(validateEntry('Note', 'x'.repeat(20_001))).toMatch(/20000/);
		expect(validateEntry('Note', 'x'.repeat(20_000))).toBeNull();
	});

	it('sorts newest first without mutating input and filters the selected campaign', () => {
		const older = entry('a', '2026-01-01T00:00:00Z', 'one');
		const newer = entry('b', '2026-02-01T00:00:00Z', 'two');
		const input = [older, newer];
		expect(newestFirst(input)).toEqual([newer, older]);
		expect(input).toEqual([older, newer]);
		expect(filterCampaign(input, 'one')).toEqual([older]);
		expect(filterCampaign(input, null)).toEqual(input);
	});
});
