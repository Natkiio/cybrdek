// Can this account open this campaign? (#214) The [id] layout asks once per
// page load, before any campaign page renders or loads its content.

import { supabase } from '#lib/supabase/client.ts';
import { myRole, type CampaignRole } from './api.ts';

export type CampaignAccess =
	| { state: 'open'; name: string; role: CampaignRole }
	| { state: 'denied' } // checked: not a member, or no such campaign
	| { state: 'unavailable' }; // couldn't check (offline, an error): never treated as either

export async function checkAccess(campaignId: string, userId: string): Promise<CampaignAccess> {
	const [role, row] = await Promise.all([
		myRole(campaignId, userId),
		supabase().from('campaigns').select('name').eq('id', campaignId).maybeSingle()
	]);
	if (role === 'unknown' || row.error) return { state: 'unavailable' };
	if (role === null || !row.data) return { state: 'denied' };
	return { state: 'open', name: (row.data as { name: string }).name, role };
}
