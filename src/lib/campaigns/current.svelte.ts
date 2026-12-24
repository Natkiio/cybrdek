// Which campaign this device is looking at (CP-1, #60). A shared reactive
// object, like `gm`. Voyage City is the public default, so someone with no
// account still sees what they always did.

import { CAMPAIGN_ID } from './paths.ts';

export const VOYAGE_CITY_ID = '00000000-0000-4000-8000-000000000001';
const STORAGE_KEY = 'cybrdek:campaign';

export interface CurrentCampaign {
	id: string;
	name: string;
}

const fallback: CurrentCampaign = { id: VOYAGE_CITY_ID, name: 'Voyage City' };

function saved(): CurrentCampaign {
	if (typeof localStorage === 'undefined') return fallback;
	try {
		const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		return typeof value?.id === 'string' && typeof value?.name === 'string' ? value : fallback;
	} catch {
		return fallback;
	}
}

export const campaign = $state<CurrentCampaign>(saved());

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
