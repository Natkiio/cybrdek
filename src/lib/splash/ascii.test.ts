import { describe, expect, it } from 'vitest';
import { glyphFor, hash } from './ascii.ts';

describe('glyphFor: the brightness-to-character ramp (#192)', () => {
	it('leaves the darkest cells empty, so the dot grid shows through', () => {
		expect(glyphFor(0, 0.5, 0.5)).toBeNull();
		expect(glyphFor(0.08, 0.5, 0.5)).toBeNull();
	});

	it('climbs from dim dots to symbols, thin letters, dense letters and blocks', () => {
		const buckets = [0.1, 0.25, 0.4, 0.55, 0.7, 0.95].map((v) => glyphFor(v, 0.5, 0.3)?.bucket);
		expect(buckets).toEqual([0, 1, 2, 3, 4, 5]);
		expect(glyphFor(0.1, 0.1, 0)?.char).toBe('.');
		expect(glyphFor(0.1, 0.9, 0)?.char).toBe(':');
		expect(glyphFor(0.55, 0.5, 0.3)?.char).toMatch(/^[A-Z0-9$%&#@]$/);
	});

	it('keeps white for the hottest spots only', () => {
		expect(glyphFor(0.79, 0.5, 0.5)?.bucket).toBe(4);
		expect(glyphFor(0.8, 0.5, 0.5)?.bucket).toBe(5);
	});

	it('picks a real character for every shimmer value', () => {
		for (const v of [0.25, 0.4, 0.55]) for (let f = 0; f < 1; f += 0.01) expect(glyphFor(v, 0.5, f)?.char).toHaveLength(1);
	});

	it('marks a quarter of block cells as half blocks', () => {
		expect(glyphFor(0.7, 0.2, 0.5)?.half).toBe(true);
		expect(glyphFor(0.7, 0.3, 0.5)?.half).toBe(false);
	});
});

describe('hash', () => {
	it('is repeatable and stays in [0, 1)', () => {
		expect(hash(3, 4)).toBe(hash(3, 4));
		for (let i = 0; i < 500; i++) {
			const h = hash(i, i * 7);
			expect(h).toBeGreaterThanOrEqual(0);
			expect(h).toBeLessThan(1);
		}
	});
});
