import { describe, expect, it } from 'vitest';
import { CHARACTER_LINKS, RULES_LINKS, currentLink } from './links.ts';

describe('currentLink', () => {
	it('picks the most specific address', () => {
		expect(currentLink('/rules/net', RULES_LINKS)?.label).toBe('NET RULES');
		expect(currentLink('/rules', RULES_LINKS)?.label).toBe('RULES');
	});

	it('counts pages below a link as that link', () => {
		expect(currentLink('/rules/net/x', RULES_LINKS)?.label).toBe('NET RULES');
		expect(currentLink('/characters/abc', CHARACTER_LINKS)?.label).toBe('ALL CHARACTERS');
		expect(currentLink('/characters/new', CHARACTER_LINKS)?.label).toBe('NEW CHARACTER');
	});

	it('does not match a longer word that only starts the same', () => {
		expect(currentLink('/rulesets', RULES_LINKS)).toBeUndefined();
		expect(currentLink('/', RULES_LINKS)).toBeUndefined();
	});
});
