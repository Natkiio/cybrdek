// Reading and writing campaign recaps through Supabase (browser only).
// Row-level security decides who reads (campaign members) and writes (its GMs).
// Recaps are never cached on the device, so nothing is left for the next account.

import { supabase } from '#lib/supabase/client.ts';
import { validateRecap, type Recap, type RecapDraft } from './logic.ts';

const columns = 'id,campaign_id,author,session_date,title,body,created_at,updated_at';
const LIST_TIMEOUT_MS = 8000;

export const NOT_THE_GM = "Only this campaign's GM can write recaps.";

const toRow = (draft: RecapDraft) => ({ session_date: draft.session_date, title: draft.title.trim(), body: draft.body });

function failure(error: { code?: string; message: string } | null, fallback: string): Error {
	if (error?.code === '42501') return new Error(NOT_THE_GM);
	return new Error(error?.message ?? fallback);
}

export async function listRecaps(campaignId: string): Promise<Recap[]> {
	const { data, error } = await supabase().from('campaign_recaps').select(columns)
		.eq('campaign_id', campaignId)
		.order('session_date').order('created_at')
		.abortSignal(AbortSignal.timeout(LIST_TIMEOUT_MS));
	if (error) throw new Error(error.message);
	return (data ?? []) as Recap[];
}

export async function createRecap(campaignId: string, draft: RecapDraft): Promise<Recap> {
	const problem = validateRecap(draft);
	if (problem) throw new Error(problem);
	const { data, error } = await supabase().from('campaign_recaps')
		.insert({ ...toRow(draft), campaign_id: campaignId }).select(columns).single();
	if (error || !data) throw failure(error, 'Could not save the recap.');
	return data as Recap;
}

export async function saveRecap(campaignId: string, id: string, draft: RecapDraft): Promise<Recap> {
	const problem = validateRecap(draft);
	if (problem) throw new Error(problem);
	const { data, error } = await supabase().from('campaign_recaps').update(toRow(draft))
		.eq('campaign_id', campaignId).eq('id', id).select(columns).single();
	if (error || !data) throw failure(error, 'Could not save the recap.');
	return data as Recap;
}

export async function deleteRecap(campaignId: string, id: string): Promise<void> {
	const { error } = await supabase().from('campaign_recaps').delete().eq('campaign_id', campaignId).eq('id', id);
	if (error) throw failure(error, 'Could not delete the recap.');
}
