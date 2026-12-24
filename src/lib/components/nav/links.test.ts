import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LINKS, CAMPAIGNS_HOME, CHARACTER_LINKS, RULES_LINKS, currentLink } from './links.ts';

describe('currentLink', () => {
	it('picks the most specific address', () => {
		expect(currentLink('/rules/net', RULES_LINKS)?.label).toBe('NET RULES');
		expect(currentLink('/rules', RULES_LINKS)?.label).toBe('RULES');
		const all = [CAMPAIGNS_HOME, ...CAMPAIGN_LINKS];
		expect(currentLink('/campaigns/stash', all)?.label).toBe('STASH');
		expect(currentLink('/campaigns', all)?.label).toBe('YOUR CAMPAIGNS');
	});

	it('counts pages below a link as that link', () => {
		expect(currentLink('/lore/night-market', CAMPAIGN_LINKS)?.label).toBe('LORE');
		expect(currentLink('/characters/abc', CHARACTER_LINKS)?.label).toBe('ALL CHARACTERS');
		expect(currentLink('/characters/new', CHARACTER_LINKS)?.label).toBe('NEW CHARACTER');
	});

	it('does not match a longer word that only starts the same', () => {
		expect(currentLink('/netrunner', CAMPAIGN_LINKS)).toBeUndefined();
		expect(currentLink('/', CAMPAIGN_LINKS)).toBeUndefined();
	});
});
