// Which "today" rent counts from (#79 + #82). A character in a campaign whose
// GM has set a game date pays rent in game time; anyone else in real time.
// What this device last saw is cached per account, so going offline doesn't
// flip a sheet back to the real date and make rent look years overdue.
import { supabase } from '#lib/supabase/client.ts';
import { gameDayNumber, gameDaysBetween } from './dates.ts';

export interface RentClock {
	today: string; // YYYY-MM-DD
	/** Set when the date is the campaign's game date. */
	game?: { day: number };
}

interface GameDay { start: string; today: string }

// Offline, the client retries for a long time: give up sooner and use the cache.
const TIMEOUT_MS = 4000;

// Scoped by account: another account on this device never reuses an answer.
const CAMPAIGN_KEY = (owner: string, character: string) => `cybrdek.character-campaign:${owner}:${character}`;
const GAME_KEY = (owner: string, campaign: string) => `cybrdek.game-today:${owner}:${campaign}`;

/** undefined: nothing cached. null: cached as "none". */
function read<T>(key: string): T | null | undefined {
	try {
		const raw = localStorage.getItem(key);
		return raw === null ? undefined : (JSON.parse(raw) as T | null);
	} catch {
		return undefined;
	}
}
function write(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Private mode or full storage: the clock still works online.
	}
}

/** The rent clock from what's known; pure, so it's easy to test. */
export function rentClock(localToday: string, game: GameDay | null): RentClock {
	return game ? { today: game.today, game: { day: gameDayNumber(game.start, game.today) } } : { today: localToday };
}

/**
 * True when a paid-until date is so far from today that it was probably set
 * on the other clock (real dates before joining a campaign, or the reverse).
 */
export function onOtherClock(paidUntil: string | null, today: string): boolean {
	return !!paidUntil && Math.abs(gameDaysBetween(today, paidUntil)) > 400;
}

/** Game dates for campaigns, by campaign id. Falls back to what this device last saw. */
export async function gameDays(owner: string, campaignIds: string[]): Promise<Map<string, GameDay>> {
	const ids = [...new Set(campaignIds)];
	const found = new Map<string, GameDay>();
	if (!ids.length) return found;
	const { data, error } = await supabase().from('campaign_calendar').select('campaign_id,start_date,game_date')
		.in('campaign_id', ids).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	if (error || !data) {
		for (const id of ids) {
			const cached = read<GameDay>(GAME_KEY(owner, id));
			if (cached) found.set(id, cached);
		}
		return found;
	}
	for (const row of data) found.set(row.campaign_id as string, { start: row.start_date as string, today: row.game_date as string });
	// A campaign with no game date (yet, or any more) runs on real time.
	for (const id of ids) write(GAME_KEY(owner, id), found.get(id) ?? null);
	return found;
}

/** The campaign one of your characters is in (null for none), or undefined when unknown. */
async function characterCampaign(characterId: string, owner: string): Promise<string | null | undefined> {
	const { data, error } = await supabase().from('characters').select('campaign_id')
		.eq('id', characterId).eq('user_id', owner).abortSignal(AbortSignal.timeout(TIMEOUT_MS)).maybeSingle();
	if (error) return read<string>(CAMPAIGN_KEY(owner, characterId));
	const campaign = (data?.campaign_id as string | null | undefined) ?? null;
	write(CAMPAIGN_KEY(owner, characterId), campaign);
	return campaign;
}

/**
 * The clock this device last knew for a character, straight away, or null
 * when it has never known it (the sheet then waits before any dated change).
 */
export function cachedRentClock(characterId: string, owner: string | null, localToday: string): RentClock | null {
	if (!owner) return rentClock(localToday, null);
	const campaign = read<string>(CAMPAIGN_KEY(owner, characterId));
	if (campaign === undefined) return null;
	if (campaign === null) return rentClock(localToday, null);
	const game = read<GameDay>(GAME_KEY(owner, campaign));
	return game === undefined ? null : rentClock(localToday, game);
}

/**
 * Rent's today for one character: asked fresh, falling back to the cache.
 * null when neither the network nor this device knows (offline, first visit).
 */
export async function rentClockFor(characterId: string, owner: string | null, localToday: string): Promise<RentClock | null> {
	if (!owner) return rentClock(localToday, null);
	const campaign = await characterCampaign(characterId, owner);
	if (campaign === undefined) return null;
	if (campaign === null) return rentClock(localToday, null);
	const game = (await gameDays(owner, [campaign])).get(campaign);
	if (game) return rentClock(localToday, game);
	// No row: the GM hasn't set a date (cached as null), or offline with nothing cached.
	return read<GameDay>(GAME_KEY(owner, campaign)) === null ? rentClock(localToday, null) : null;
}
