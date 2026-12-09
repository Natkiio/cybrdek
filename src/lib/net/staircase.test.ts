import { expect, it } from 'vitest';
import { staircaseRows } from './staircase.ts';

it('levels a fork and places the merge below the longer branch despite list order', () => {
	const floors = ['merge', 'left', 'right', 'deep', 'entry'].map(id => ({ id }));
	const edges = [['entry','left'], ['entry','right'], ['right','deep'], ['left','merge'], ['deep','merge']]
		.map(([from,to]) => ({ from,to }));
	expect(staircaseRows(floors, edges).map(row => row.map(f => f.id)))
		.toEqual([['entry'], ['left','right'], ['deep'], ['merge']]);
});
