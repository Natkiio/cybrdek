// What the top bar links to (#214). The campaign's places still live at
// today's addresses; 1b moves them under /campaigns/<id>.

export interface NavLink {
	href: string;
	label: string;
	gmOnly?: boolean;
	/** A small tag after the label, e.g. GM beside a campaign you run. */
	badge?: string;
}

export const CHARACTER_LINKS: NavLink[] = [
	{ href: '/characters', label: 'ALL CHARACTERS' },
	{ href: '/characters/new', label: 'NEW CHARACTER' }
];

/** Always in the CAMPAIGNS menu: your campaigns, to start or join one (#214). */
export const CAMPAIGNS_HOME: NavLink = { href: '/campaigns', label: 'YOUR CAMPAIGNS' };

/** A campaign's places, as tabs in its campaign bar; `place` is the path under /campaigns/<id>. */
export interface CampaignPlace {
	place: string;
	label: string;
	gmOnly?: boolean;
}

export const CAMPAIGN_PLACES: CampaignPlace[] = [
	{ place: '', label: 'OVERVIEW' },
	{ place: 'party', label: 'PARTY' },
	{ place: 'map', label: 'MAP' },
	{ place: 'battle', label: 'BATTLE' },
	{ place: 'dice', label: 'DICE' },
	{ place: 'combat', label: 'COMBAT' },
	{ place: 'net', label: 'NET' },
	{ place: 'lore', label: 'LORE' },
	{ place: 'journal', label: 'JOURNAL' },
	{ place: 'messages', label: 'MESSAGES' },
	{ place: 'stash', label: 'STASH' },
	{ place: 'calendar', label: 'CALENDAR' },
	{ place: 'timeline', label: 'TIMELINE' },
	{ place: 'npcs', label: 'NPCS', gmOnly: true }
];

export const RULES_LINKS: NavLink[] = [
	{ href: '/rules', label: 'RULES' },
	{ href: '/rules/net', label: 'NET RULES' }
];

export const DICE_LINK: NavLink = { href: '/dice', label: 'DICE' };

/** The link for this page: the longest address it sits under, so /rules/net is NET RULES, not RULES. */
export function currentLink(pathname: string, links: readonly NavLink[]): NavLink | undefined {
	let best: NavLink | undefined;
	for (const link of links) {
		const under = pathname === link.href || pathname.startsWith(`${link.href}/`);
		if (under && (!best || link.href.length > best.href.length)) best = link;
	}
	return best;
}
