/**
 * A small seeded random source (mulberry32). Same seed, same sequence, so a test that
 * rolls hundreds of random characters can reproduce any failure. Returns numbers in
 * [0, 1), like Math.random.
 */
export function seededRng(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
