import { expect, it } from 'vitest';
import { stashProblem } from './stash.ts';
import type { GearItem } from './gear.ts';

const gun: GearItem = { id: 'g1', kind: 'weapon', name: 'Militech Avenger', damage: '3d6', rof: 2 };

it('keeps cyberdecks, nameless and over-long items out of the picker', () => {
	expect(stashProblem(gun)).toBeNull();
	expect(stashProblem({ ...gun, cyberdeck: {} as never })).toMatch(/cyberdeck/);
	expect(stashProblem({ ...gun, name: '  ' })).toMatch(/name/);
	expect(stashProblem({ ...gun, name: 'x'.repeat(81) })).toMatch(/80/);
});
