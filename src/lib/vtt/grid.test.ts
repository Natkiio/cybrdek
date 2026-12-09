import { describe, expect, it } from 'vitest';
import { cellOf, clampToMap, squaresBetween, initials, normaliseOffset, snap, step, validGrid, type Grid } from './grid.ts';

const grid: Grid = { size: 70, x: 10, y: 20 };

describe('snap', () => {
	it('centres a one-square token in the square it was dropped in', () => {
		expect(snap(grid, 10 + 70 * 2 + 5, 20 + 70 * 3 + 60)).toEqual({ x: 10 + 70 * 2.5, y: 20 + 70 * 3.5 });
	});
	it('puts a two-square token on the nearest grid corner', () => {
		expect(snap(grid, 10 + 70 * 2 + 30, 20 + 70 * 2 + 40, 2)).toEqual({ x: 10 + 70 * 2, y: 20 + 70 * 3 });
	});
	it('centres a three-square token in a square', () => {
		expect(snap(grid, 10 + 70 * 4 + 10, 20 + 70 * 4 + 10, 3)).toEqual({ x: 10 + 70 * 4.5, y: 20 + 70 * 4.5 });
	});
	it('works left of and above the offset', () => {
		expect(snap(grid, 5, 5)).toEqual({ x: 10 - 35, y: 20 - 35 });
	});
});

it('clamps a drop off the edge back onto the map', () => {
	expect(clampToMap({ x: -40, y: 900 }, 800, 600)).toEqual({ x: 0, y: 600 });
});

it('finds the square a point is in', () => {
	expect(cellOf(grid, 10 + 70 * 2 + 1, 20 + 70 * 5 - 1)).toEqual({ col: 2, row: 4 });
});

it('steps one square with the keyboard and stays snapped', () => {
	expect(step(grid, { x: 45, y: 55 }, 1, 0)).toEqual({ x: 115, y: 55 });
	expect(step(grid, { x: 45, y: 55 }, 0, -1)).toEqual({ x: 45, y: -15 });
});

it('checks a typed grid like the database does', () => {
	expect(validGrid(grid)).toBeNull();
	expect(validGrid({ ...grid, size: 4 })).toMatch(/8 to 1024/);
	expect(validGrid({ ...grid, x: -1 })).toMatch(/offset/);
	expect(validGrid({ ...grid, size: Number.NaN })).toMatch(/8 to 1024/);
});

it('folds an offset into the first square', () => {
	expect(normaliseOffset(75, 70)).toBe(5);
	expect(normaliseOffset(-5, 70)).toBe(65);
});

it('makes initials for a token face', () => {
	expect(initials('Rook')).toBe('RO');
	expect(initials('Ganger 2')).toBe('G2');
	expect(initials('  ')).toBe('?');
});

describe('squaresBetween', () => {
	const g: Grid = { size: 70, x: 0, y: 0 };
	it('counts a diagonal step as one square', () => {
		expect(squaresBetween(g, { x: 35, y: 35 }, { x: 105, y: 105 })).toBe(1);
		expect(squaresBetween(g, { x: 35, y: 35 }, { x: 245, y: 105 })).toBe(3);
	});
	it('is zero on the same square and works from a big token on a corner', () => {
		expect(squaresBetween(g, { x: 35, y: 35 }, { x: 35, y: 35 })).toBe(0);
		expect(squaresBetween(g, { x: 70, y: 70 }, { x: 315, y: 35 })).toBe(4); // 3.5 squares rounds to 4
	});
});
