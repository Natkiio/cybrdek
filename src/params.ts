// Route parameter matchers (#214).
import { defineParams } from '@sveltejs/kit/params';
import { CAMPAIGN_ID } from '#lib/campaigns/paths.ts';

export const params = defineParams({
	// /campaigns/<id> matches only campaign ids (UUIDs), so /campaigns/stash and
	// other old addresses fall through to the old-address redirect.
	campaign: (param) => (CAMPAIGN_ID.test(param) ? param : undefined)
});
