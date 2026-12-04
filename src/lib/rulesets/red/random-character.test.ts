import { describe, expect, it } from 'vitest';
import { seededRng } from '#lib/engine/seeded.ts';
import { buildCharacter, SKILL_POINTS, skillPointsSpent, validateCreation, validateHandle, validateSkills } from './creation.ts';
import { red } from './index.ts';
import { randomCharacter, randomHandle, randomSkills, ROLE_FOCUS } from './random-character.ts';
import { roles } from './roles.ts';
import { skills } from './skills.ts';

describe('randomCharacter', () => {
	it('is always valid and buildable (1,000 rolls)', () => {
		const rng = seededRng(138);
		for (let i = 0; i < 1000; i++) {
			const input = randomCharacter(rng);
			expect(validateCreation(input)).toEqual([]);
			expect(skillPointsSpent(input.skills)).toBeLessThanOrEqual(SKILL_POINTS);
			expect(() => buildCharacter(input, red, `r${i}`)).not.toThrow();
		}
	});

	it('gives Netrunners starter picks and nobody else', () => {
		const rng = seededRng(7);
		const rolled = Array.from({ length: 300 }, () => randomCharacter(rng));
		for (const c of rolled) expect(c.netrunnerKit !== null).toBe(c.role === 'netrunner');
		// 300 rolls over 10 Roles: every Role turns up.
		expect(new Set(rolled.map((c) => c.role)).size).toBe(roles.length);
	});

	it('copes with the extremes of the random source', () => {
		expect(validateCreation(randomCharacter(() => 0))).toEqual([]);
		expect(validateCreation(randomCharacter(() => 0.999999))).toEqual([]);
	});
});

describe('randomSkills', () => {
	it('spends every skill point', () => {
		const rng = seededRng(3);
		for (const role of roles) {
			const levels = randomSkills(role.id, rng);
			expect(validateSkills(levels)).toEqual([]);
			expect(skillPointsSpent(levels)).toBe(SKILL_POINTS);
		}
	});

	it("favours the Role's focus skills", () => {
		const rng = seededRng(11);
		let focusLevels = 0;
		let otherLevels = 0;
		for (let i = 0; i < 100; i++) {
			const levels = randomSkills('solo', rng);
			for (const s of skills) (ROLE_FOCUS.solo.includes(s.id) ? (focusLevels += levels[s.id]) : (otherLevels += levels[s.id]));
		}
		const focusAvg = focusLevels / ROLE_FOCUS.solo.length;
		const otherAvg = otherLevels / (skills.length - ROLE_FOCUS.solo.length);
		expect(focusAvg).toBeGreaterThan(otherAvg * 2);
	});

	it('only names real skills and Roles in ROLE_FOCUS', () => {
		const skillIds = new Set(skills.map((s) => s.id));
		expect(Object.keys(ROLE_FOCUS).sort()).toEqual(roles.map((r) => r.id).sort());
		for (const ids of Object.values(ROLE_FOCUS)) for (const id of ids) expect(skillIds).toContain(id);
	});
});

describe('randomHandle', () => {
	it('always gives a valid two-part handle', () => {
		const rng = seededRng(5);
		for (let i = 0; i < 100; i++) {
			const handle = randomHandle(rng);
			expect(validateHandle(handle)).toEqual([]);
			expect(handle.split(' ')).toHaveLength(2);
		}
	});
});
