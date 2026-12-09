// =============================================================================
// range.ts: Cyberpunk RED distances on a grid and ranged attack DVs
// =============================================================================
// On a grid one square is 2 m/yds, and moving diagonally counts as one square
// (Core p. 127, "Move Action"). Ranged attacks have a DV from the weapon type
// and the distance band (Core p. 173 "Single Shot DVs Based on Range" and
// "Autofire DVs Based on Range"). Numbers only: no rule text.
// =============================================================================

export const METRES_PER_SQUARE = 2;

/** The upper edge of each range band, in m/yds. Beyond 800 nothing can hit. */
export const RANGE_BANDS = [6, 12, 25, 50, 100, 200, 400, 800] as const;

type Row = readonly (number | null)[];
const PISTOL: Row = [13, 15, 20, 25, 30, 30, null, null];
const SMG: Row = [15, 13, 15, 20, 25, 25, 30, null];

/** Single-shot DVs per band, keyed by the gear WeaponType id. */
const SINGLE: Record<string, Row> = {
	'medium-pistol': PISTOL,
	'heavy-pistol': PISTOL,
	'very-heavy-pistol': PISTOL,
	smg: SMG,
	'heavy-smg': SMG,
	shotgun: [13, 15, 20, 25, 30, 35, null, null], // firing slugs
	'assault-rifle': [17, 16, 15, 13, 15, 20, 25, 30],
	'sniper-rifle': [30, 25, 25, 20, 15, 16, 17, 20],
	bow: [15, 13, 15, 17, 20, 22, null, null],
	'grenade-launcher': [16, 15, 15, 17, 20, 22, 25, null],
	'rocket-launcher': [17, 16, 15, 15, 20, 20, 25, 30]
};

const AUTO_SMG: Row = [20, 17, 20, 25, 30, null, null, null];
/** Autofire DVs: only SMGs and assault rifles can autofire. */
const AUTOFIRE: Record<string, Row> = {
	smg: AUTO_SMG,
	'heavy-smg': AUTO_SMG,
	'assault-rifle': [22, 20, 17, 20, 25, null, null, null]
};

export type FireMode = 'single' | 'autofire';

/** Whether a weapon type has a row on the range table. */
export function hasRange(weaponType: string | undefined, mode: FireMode = 'single'): boolean {
	return !!weaponType && weaponType in (mode === 'autofire' ? AUTOFIRE : SINGLE);
}

/** Which band (0–7) a distance in m/yds falls in, or null when it's past 800. */
export function rangeBand(metres: number): number | null {
	const band = RANGE_BANDS.findIndex((edge) => metres <= edge);
	return band === -1 ? null : band;
}

/**
 * The DV to hit at a distance, or null when the weapon can't reach (N/A on the
 * table) or has no row (melee, or autofire on a weapon without it).
 */
export function rangeDv(weaponType: string, metres: number, mode: FireMode = 'single'): number | null {
	const row = (mode === 'autofire' ? AUTOFIRE : SINGLE)[weaponType];
	const band = rangeBand(metres);
	return row && band !== null ? row[band] : null;
}
