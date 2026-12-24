import { describe, expect, it } from 'vitest';
import { campaignPath, legacyPlace, legacyTarget } from './paths.ts';

const ID = '8c1f2a00-0000-4000-8000-000000000001';

describe('campaignPath', () => {
	it('builds overview and place addresses', () => {
		expect(campaignPath(ID)).toBe(`/campaigns/${ID}`);
		expect(campaignPath(ID, 'map')).toBe(`/campaigns/${ID}/map`);
		expect(campaignPath(ID, '/lore/night-market/edit')).toBe(`/campaigns/${ID}/lore/night-market/edit`);
	});
});

describe('old addresses', () => {
	it('maps every old page, deep paths included', () => {
		expect(legacyPlace('/map')).toBe('map');
		expect(legacyPlace('/map/areas')).toBe('map/areas');
		expect(legacyPlace('/net/table')).toBe('net/table');
		expect(legacyPlace('/vtt')).toBe('battle');
		expect(legacyPlace('/lore/new')).toBe('lore/new');
		expect(legacyPlace('/lore/a-b/edit')).toBe('lore/a-b/edit');
		expect(legacyPlace('/campaigns/stash')).toBe('stash');
		expect(legacyPlace('/campaigns')).toBeNull();
		expect(legacyPlace('/network')).toBeNull();
	});

	it('goes to the last-opened campaign, keeping query and hash', () => {
		expect(legacyTarget(new URL('https://x/lore/a?q=1#top'), ID)).toBe(`/campaigns/${ID}/lore/a?q=1#top`);
		expect(legacyTarget(new URL('https://x/vtt'), ID)).toBe(`/campaigns/${ID}/battle`);
	});

	it('sends you to your campaigns when there is no valid last-opened id', () => {
		expect(legacyTarget(new URL('https://x/map'), null)).toBe('/campaigns');
		expect(legacyTarget(new URL('https://x/map'), 'not-a-uuid')).toBe('/campaigns');
		expect(legacyTarget(new URL('https://x/map'), '../../account')).toBe('/campaigns');
	});
});
