// Campaign addresses (#214): every campaign page lives under /campaigns/<id>.

/** A campaign id: the database's UUIDs. Anything else is never looked up. */
export const CAMPAIGN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A campaign's page: `campaignPath(id)` is its overview, `campaignPath(id, 'map')` its map. */
export function campaignPath(id: string, place = ''): string {
	const rest = place.replace(/^\/+/, '');
	return `/campaigns/${encodeURIComponent(id)}${rest ? `/${rest}` : ''}`;
}

/** Old global addresses and where they live now, as a place under the campaign. */
const LEGACY: [prefix: string, place: string][] = [
	['/campaigns/party', 'party'],
	['/campaigns/stash', 'stash'],
	['/campaigns/calendar', 'calendar'],
	['/campaigns/timeline', 'timeline'],
	['/vtt', 'battle'],
	['/map', 'map'],
	['/combat', 'combat'],
	['/net', 'net'],
	['/lore', 'lore'],
	['/journal', 'journal'],
	['/messages', 'messages'],
	['/npcs', 'npcs']
];

/** The place an old address meant (`/lore/x/edit` → `lore/x/edit`), or null if it isn't one. */
export function legacyPlace(pathname: string): string | null {
	for (const [prefix, place] of LEGACY) {
		if (pathname === prefix) return place;
		if (pathname.startsWith(`${prefix}/`)) return `${place}${pathname.slice(prefix.length)}`;
	}
	return null;
}

/**
 * Where an old bookmark goes: the same page in the campaign you last opened,
 * keeping its query and hash; your campaign list if there's no valid one.
 */
export function legacyTarget(url: URL, lastOpenedId: string | null): string {
	const place = legacyPlace(url.pathname);
	if (place === null || !lastOpenedId || !CAMPAIGN_ID.test(lastOpenedId)) return '/campaigns';
	return `${campaignPath(lastOpenedId, place)}${url.search}${url.hash}`;
}
