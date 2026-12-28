import type { CampaignRole } from './api.ts';

function key(userId: string, campaignId: string) {
	return `cybrdek:offline-membership:${userId}:${campaignId}`;
}

/** Last verified role, used only to read existing offline copies when the network is unavailable. */
export function offlineRole(userId: string, campaignId: string): CampaignRole | null {
	try {
		const role = localStorage.getItem(key(userId, campaignId));
		return role === 'gm' || role === 'player' ? role : null;
	} catch {
		return null;
	}
}

export function rememberMembership(userId: string, campaignId: string, role: CampaignRole) {
	try {
		localStorage.setItem(key(userId, campaignId), role);
	} catch {
		// Online access still works when storage is unavailable.
	}
}

export function forgetMembership(userId: string, campaignId: string) {
	try {
		localStorage.removeItem(key(userId, campaignId));
	} catch {
		// Storage may be disabled.
	}
}
