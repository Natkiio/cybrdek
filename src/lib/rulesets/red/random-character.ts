// =============================================================================
// random-character.ts: roll up a complete, valid Complete Package character (#138)
// =============================================================================
// Every function takes the random source as an argument (like Math.random: a
// number in [0, 1)), so tests can pass a seeded one and check many rolls.
// =============================================================================

import { defaultSkills, randomStats, SKILL_MAX, SKILL_POINTS, skillPointsSpent, type CreationInput } from './creation.ts';
import { roles } from './roles.ts';
import { skills } from './skills.ts';
import { NETRUNNER_KIT } from './starter-kits.ts';

type Rng = () => number;

/** One item from a list. */
const pick = <T>(list: readonly T[], rng: Rng): T => list[Math.floor(rng() * list.length)];

// Original street-name parts, mixed together: "Razor Saint", "Static Wren"...
const HANDLE_FIRST = [
	'Neon', 'Chrome', 'Static', 'Razor', 'Ghost', 'Rust', 'Ash', 'Volt', 'Glitch', 'Cinder',
	'Hex', 'Jinx', 'Echo', 'Nova', 'Slate', 'Vandal', 'Torque', 'Sable', 'Kilo', 'Ember'
];
const HANDLE_SECOND = [
	'Jack', 'Kid', 'Wire', 'Fang', 'Saint', 'Rook', 'Dog', 'Byte', 'Lotus', 'Viper',
	'Wren', 'Mara', 'Socket', 'Halo', 'Crow', 'Shiv', 'Patch', 'Dex', 'Moth', 'Tank'
];

export function randomHandle(rng: Rng = Math.random): string {
	return `${pick(HANDLE_FIRST, rng)} ${pick(HANDLE_SECOND, rng)}`;
}

/**
 * Skills each Role leans on, so a random Solo can shoot and a random Medtech can heal.
 * These are our own thematic picks for random characters, not the rulebook's lists.
 */
export const ROLE_FOCUS: Record<string, readonly string[]> = {
	rockerboy: ['play-instrument', 'composition', 'persuasion', 'streetwise', 'wardrobe-style', 'brawling', 'handgun'],
	solo: ['handgun', 'shoulder-arms', 'autofire', 'evasion', 'melee-weapon', 'tactics', 'resist-torture-drugs'],
	netrunner: ['electronics-security-tech', 'cybertech', 'basic-tech', 'conceal-reveal-object', 'library-search', 'cryptography', 'handgun'],
	tech: ['basic-tech', 'cybertech', 'weaponstech', 'land-vehicle-tech', 'electronics-security-tech', 'science', 'shoulder-arms'],
	medtech: ['paramedic', 'first-aid', 'science', 'cybertech', 'human-perception', 'deduction', 'handgun'],
	media: ['conversation', 'persuasion', 'human-perception', 'photography-film', 'deduction', 'library-search', 'streetwise'],
	exec: ['business', 'bureaucracy', 'persuasion', 'accounting', 'human-perception', 'personal-grooming', 'wardrobe-style'],
	lawman: ['handgun', 'shoulder-arms', 'criminology', 'interrogation', 'tracking', 'deduction', 'drive-land-vehicle'],
	fixer: ['trading', 'bribery', 'business', 'streetwise', 'persuasion', 'local-expert', 'handgun'],
	nomad: ['drive-land-vehicle', 'land-vehicle-tech', 'wilderness-survival', 'animal-handling', 'tracking', 'shoulder-arms', 'melee-weapon']
};

/** How much likelier a focus skill is to get each point than any other skill. */
const FOCUS_WEIGHT = 8;

/**
 * Random skill levels for a Role: Basic skills start at 2, then points go one level at a
 * time to skills that can still afford one, with the Role's focus skills favoured.
 * Never spends more than SKILL_POINTS or takes a skill above SKILL_MAX.
 */
export function randomSkills(roleId: string, rng: Rng = Math.random): Record<string, number> {
	const levels = defaultSkills();
	const focus = new Set(ROLE_FOCUS[roleId] ?? []);
	let left = SKILL_POINTS - skillPointsSpent(levels);
	for (;;) {
		const open = skills.filter((s) => levels[s.id] < SKILL_MAX && s.costMultiplier <= left);
		if (!open.length) break;
		const weights = open.map((s) => (focus.has(s.id) ? FOCUS_WEIGHT : 1));
		let roll = rng() * weights.reduce((a, b) => a + b, 0);
		let i = 0;
		while (i < open.length - 1 && roll >= weights[i]) roll -= weights[i++];
		levels[open[i].id] += 1;
		left -= open[i].costMultiplier;
	}
	return levels;
}

/** Random Netrunner starter picks: one program from each pair. */
export function randomKitPicks(rng: Rng = Math.random): string[] {
	return NETRUNNER_KIT.choices.map((pair) => pick(pair, rng));
}

/** A complete random character: handle, Role, STATs, skills and (for a Netrunner) the starter kit. */
export function randomCharacter(rng: Rng = Math.random): Required<CreationInput> {
	const role = pick(roles, rng).id;
	return {
		handle: randomHandle(rng),
		role,
		stats: randomStats(rng),
		skills: randomSkills(role, rng),
		netrunnerKit: role === 'netrunner' ? randomKitPicks(rng) : null
	};
}
