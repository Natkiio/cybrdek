// The campaign open on this page (#60, #214). A shared reactive object, like
// `gm`. Empty outside campaign pages: only /campaigns/<id> sets it, once this
// account's membership is known. There's no default campaign any more.

import { CAMPAIGN_ID } from './paths.ts';

/** The public sample campaign's id. Kept for the code that still special-cases it; nothing opens it by default. */
export const VOYAGE_CITY_ID = '00000000-0000-4000-8000-000000000001';
const STORAGE_KEY = 'cybrdek:campaign'; // the last opened campaign, nothing more

export interface CurrentCampaign {
	id: string;
	name: string;
}

export const campaign = $state<CurrentCampaign>({ id: '', name: '' });

// ---- Campaigns as places (#214) ------------------------------------------
// The address is the authority: /campaigns/<id> sets `campaign` once its
// membership is known. A page load opens at most one campaign; moving to
// another one is a full reload, so no state from the last one survives.

let openedId: string | null = null;

/** The campaign this page load opened, if any. */
export const openedCampaignId = () => openedId;

/** Set the open campaign (from the [id] layout only) and remember it as last opened. */
export function openCampaign(next: CurrentCampaign) {
	openedId = next.id;
	campaign.id = next.id;
	campaign.name = next.name;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: next.id, name: next.name }));
	} catch {
		// Storage blocked: old addresses just won't know where to go.
	}
}

/** The campaign last opened on this device, if it's a well-formed one; for old addresses and Home. */
export function lastOpened(): CurrentCampaign | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		return typeof value?.id === 'string' && typeof value?.name === 'string' && CAMPAIGN_ID.test(value.id) ? value : null;
	} catch {
		return null;
	}
}
