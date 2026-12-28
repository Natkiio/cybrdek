// Can this account open this campaign? (#214) The [id] layout asks once per
// page load, before any campaign page renders or loads its content.

import { supabase } from '#lib/supabase/client.ts';
import type { CampaignRole } from './api.ts';

export type CampaignAccess =
	| { state: 'open'; name: string; role: CampaignRole }
	| { state: 'denied' } // checked: not a member, or no such campaign
	| { state: 'unavailable' }; // couldn't check (offline, an error): never treated as either

const TIMEOUT_MS = 10000;

export async function checkAccess(campaignId: string, userId: string): Promise<CampaignAccess> {
	// No retries: offline, cached lore and maps should open at once, not after
	// supabase-js backs off three times. The layout offers TRY AGAIN instead.
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	const [member, row] = await Promise.all([
		supabase().from('campaign_members').select('role').eq('campaign_id', campaignId).eq('user_id', userId)
			.retry(false).abortSignal(signal).maybeSingle(),
		supabase().from('campaigns').select('name').eq('id', campaignId).retry(false).abortSignal(signal).maybeSingle()
	]);
	if (member.error || row.error) return { state: 'unavailable' };
	if (!member.data || !row.data) return { state: 'denied' };
	return { state: 'open', name: (row.data as { name: string }).name, role: (member.data as { role: CampaignRole }).role };
}
