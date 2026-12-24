// What the top bar links to (#214). The campaign's places still live at
// today's addresses; 1b moves them under /campaigns/<id>.

export interface NavLink {
	href: string;
	label: string;
	gmOnly?: boolean;
}

export const CHARACTER_LINKS: NavLink[] = [
	{ href: '/characters', label: 'ALL CHARACTERS' },
	{ href: '/characters/new', label: 'NEW CHARACTER' }
];

/** Always in the CAMPAIGNS menu: your list, and the open campaign's hub (#214). */
export const CAMPAIGNS_HOME: NavLink = { href: '/campaigns', label: 'YOUR CAMPAIGNS' };

/** The open campaign's places: shown only once you're known to be its member. */
export const CAMPAIGN_LINKS: NavLink[] = [
	{ href: '/campaigns/party', label: 'PARTY' },
	{ href: '/map', label: 'MAP' },
	{ href: '/vtt', label: 'BATTLE' },
	{ href: '/combat', label: 'COMBAT' },
	{ href: '/net', label: 'NET' },
	{ href: '/lore', label: 'LORE' },
	{ href: '/journal', label: 'JOURNAL' },
	{ href: '/messages', label: 'MESSAGES' },
	{ href: '/campaigns/stash', label: 'STASH' },
	{ href: '/campaigns/calendar', label: 'CALENDAR' },
	{ href: '/campaigns/timeline', label: 'TIMELINE' },
	{ href: '/npcs', label: 'NPCS', gmOnly: true }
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
