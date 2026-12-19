import { expect, it } from 'vitest';
import { canFollow, staircaseRows } from './staircase.ts';

it('levels a fork and places the merge below the longer branch despite list order', () => {
	const floors = ['merge', 'left', 'right', 'deep', 'entry'].map(id => ({ id }));
	const edges = [['entry','left'], ['entry','right'], ['right','deep'], ['left','merge'], ['deep','merge']]
		.map(([from,to]) => ({ from,to }));
	expect(staircaseRows(floors, edges).map(row => row.map(f => f.id)))
		.toEqual([['entry'], ['left','right'], ['deep'], ['merge']]);
});

it('allows an open outgoing edge and retreat only along the arrival edge', () => {
	const graph = {
		entranceId: 'entry',
		connections: [{ from: 'left', to: 'merge' }, { from: 'right', to: 'merge' }],
		lockedExits: ['right']
	};
	expect(canFollow(graph, null, 'entry')).toBe(true);
	expect(canFollow(graph, 'right', 'merge')).toBe(false);
	expect(canFollow(graph, 'left', 'merge')).toBe(true);
	expect(canFollow(graph, 'merge', 'right', 'left')).toBe(false);
	expect(canFollow(graph, 'merge', 'left', 'left')).toBe(true);
});
