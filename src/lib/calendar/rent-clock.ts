// Which "today" rent counts from (#79 + #82). A character in a campaign whose
// GM has set a game date pays rent in game time; anyone else in real time.
// The last game date seen is kept on the device, so going offline doesn't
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

const CAMPAIGN_KEY = (character: string) => `cybrdek.character-campaign:${character}`;
const GAME_KEY = (campaign: string) => `cybrdek.game-today:${campaign}`;

function read<T>(key: string): T | null {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}
function write(key: string, value: unknown) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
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
export async function gameDays(campaignIds: string[]): Promise<Map<string, GameDay>> {
	const ids = [...new Set(campaignIds)];
	const found = new Map<string, GameDay>();
	if (!ids.length) return found;
	const { data, error } = await supabase().from('campaign_calendar').select('campaign_id,start_date,game_date').in('campaign_id', ids)
		.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	if (error || !data) {
		for (const id of ids) {
			const cached = read<GameDay>(GAME_KEY(id));
			if (cached) found.set(id, cached);
		}
		return found;
	}
	for (const row of data) found.set(row.campaign_id as string, { start: row.start_date as string, today: row.game_date as string });
	// A campaign with no game date (yet, or any more) runs on real time.
	for (const id of ids) write(GAME_KEY(id), found.get(id) ?? null);
	return found;
}

/** The campaign one of your characters is in: null for none, cached for offline. */
export async function characterCampaign(characterId: string, owner: string): Promise<string | null> {
	const { data, error } = await supabase().from('characters').select('campaign_id')
		.eq('id', characterId).eq('user_id', owner).abortSignal(AbortSignal.timeout(TIMEOUT_MS)).maybeSingle();
	if (error) return read<string>(CAMPAIGN_KEY(characterId));
	const campaign = (data?.campaign_id as string | null | undefined) ?? null;
	write(CAMPAIGN_KEY(characterId), campaign);
	return campaign;
}

/** Rent's today for one character on the sheet. */
export async function rentClockFor(characterId: string, owner: string | null, localToday: string): Promise<RentClock> {
	if (!owner) return rentClock(localToday, null);
	const campaign = await characterCampaign(characterId, owner);
	if (!campaign) return rentClock(localToday, null);
	return rentClock(localToday, (await gameDays([campaign])).get(campaign) ?? null);
}
