// The battle table's square grid (#177), in the map's own pixels. Pure maths,
// so it is easy to test: the board and the database both use map pixels.

export interface Grid {
	size: number; // one square, in map pixels
	x: number; // where the first vertical line falls
	y: number; // where the first horizontal line falls
}

export const MIN_GRID = 8;
export const MAX_GRID = 1024;

/**
 * The centre a token of `squares` across snaps to, nearest to (px, py).
 * An odd-sized token centres in a square; an even-sized one on a corner.
 */
export function snap(grid: Grid, px: number, py: number, squares = 1): { x: number; y: number } {
	const half = squares / 2;
	const axis = (p: number, offset: number) => offset + (Math.round((p - offset) / grid.size - half) + half) * grid.size;
	return { x: axis(px, grid.x), y: axis(py, grid.y) };
}

/** Keep a token's centre on the map, so the database never refuses a drag off the edge. */
export function clampToMap(point: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
	return { x: Math.min(Math.max(point.x, 0), width), y: Math.min(Math.max(point.y, 0), height) };
}

/** The square (column, row) a point is in: for labels and keyboard moves. */
export function cellOf(grid: Grid, px: number, py: number): { col: number; row: number } {
	return { col: Math.floor((px - grid.x) / grid.size), row: Math.floor((py - grid.y) / grid.size) };
}

/**
 * Whole squares between two snapped points (token centres or square centres).
 * A diagonal step counts as one square, as in Cyberpunk RED, so this is the
 * larger of the two axis distances.
 */
export function squaresBetween(grid: Grid, a: { x: number; y: number }, b: { x: number; y: number }): number {
	return Math.max(Math.round(Math.abs(a.x - b.x) / grid.size), Math.round(Math.abs(a.y - b.y) / grid.size));
}

/** One step for a keyboard move: a whole square in a direction, snapped. */
export function step(grid: Grid, from: { x: number; y: number }, dx: number, dy: number, squares = 1) {
	return snap(grid, from.x + dx * grid.size, from.y + dy * grid.size, squares);
}

/** Whether a grid the GM typed is one the database will take. */
export function validGrid(grid: Grid): string | null {
	if (!Number.isFinite(grid.size) || grid.size < MIN_GRID || grid.size > MAX_GRID)
		return `A square is ${MIN_GRID} to ${MAX_GRID} pixels.`;
	if (!Number.isFinite(grid.x) || !Number.isFinite(grid.y) || grid.x < 0 || grid.y < 0 || grid.x >= MAX_GRID || grid.y >= MAX_GRID)
		return `The grid offset is 0 to ${MAX_GRID - 1} pixels.`;
	return null;
}

/** An offset folded into the first square, so nudging the grid round and round stays valid. */
export function normaliseOffset(offset: number, size: number): number {
	return ((offset % size) + size) % size;
}

/** Initials for a token's face: "Rook" → "RO", "Ganger 2" → "G2". */
export function initials(label: string): string {
	const words = label.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return '?';
	if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
	return (words[0][0] + words[1][0]).toUpperCase();
}
