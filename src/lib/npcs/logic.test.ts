import { describe, expect, it } from 'vitest';
import { blankNpc, combatInput, validateNpc, type NpcSheet } from './logic.ts';

describe('NPC quick sheet validation', () => {
	it('accepts a complete GM-authored sheet and maps only combat stats', () => {
		const draft = { ...blankNpc(), name: 'My Guard', role: 'Lookout', weapons: 'Homemade bow' };
		expect(validateNpc(draft)).toBeNull();
		expect(combatInput({ ...draft, id: 'one', owner_id: 'owner', created_at: '', updated_at: '' } as NpcSheet))
			.toEqual({ name: 'My Guard', ref: 6, hp: 30, spHead: 0, spBody: 0 });
	});
	it('rejects invalid names, stats and long free text', () => {
		expect(validateNpc({ ...blankNpc(), name: ' ' })).toMatch(/Name/);
		expect(validateNpc({ ...blankNpc(), name: 'x'.repeat(61) })).toMatch(/Name/);
		expect(validateNpc({ ...blankNpc(), name: 'Guard', hp: 0 })).toMatch(/HP/);
		expect(validateNpc({ ...blankNpc(), name: 'Guard', ref: 1.5 })).toMatch(/REF/);
		expect(validateNpc({ ...blankNpc(), name: 'Guard', notes: 'x'.repeat(4001) })).toMatch(/Notes/);
	});
});
