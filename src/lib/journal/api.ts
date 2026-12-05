import { supabase } from '#lib/supabase/client.ts';
import type { JournalEntry } from './logic.ts';

export const NOT_A_MEMBER = "You can only share with the GM of a campaign you've joined.";

const columns = 'id,owner,title,body,created_at,updated_at,campaign_id,shared_with_gm';

export async function listOwnEntries(owner: string): Promise<JournalEntry[]> {
	const { data, error } = await supabase().from('journal_entries').select(columns)
		.eq('owner', owner).order('created_at', { ascending: false });
	if (error) throw new Error(error.message);
	return (data ?? []) as JournalEntry[];
}

export async function listSharedEntries(campaignId: string): Promise<JournalEntry[]> {
	const { data, error } = await supabase().from('journal_entries').select(columns)
		.eq('campaign_id', campaignId).eq('shared_with_gm', true).order('created_at', { ascending: false });
	if (error) throw new Error(error.message);
	return (data ?? []) as JournalEntry[];
}

export async function createEntry(campaignId: string | null): Promise<JournalEntry> {
	const { data, error } = await supabase().from('journal_entries')
		.insert({ title: 'Untitled entry', body: '', campaign_id: campaignId })
		.select(columns).single();
	if (error || !data) throw new Error(error?.message ?? 'Could not create the entry.');
	return data as JournalEntry;
}

export async function saveEntry(owner: string, id: string, patch: Pick<JournalEntry, 'title' | 'body' | 'shared_with_gm'>): Promise<JournalEntry> {
	const { data, error } = await supabase().from('journal_entries').update(patch)
		.eq('id', id).eq('owner', owner).select(columns).single();
	// The database only lets members of the entry's campaign share it with its GM.
	if (error?.code === '42501' && patch.shared_with_gm) throw new Error(NOT_A_MEMBER);
	if (error || !data) throw new Error(error?.message ?? 'Could not save the entry.');
	return data as JournalEntry;
}

export async function removeEntry(owner: string, id: string): Promise<void> {
	const { error } = await supabase().from('journal_entries').delete().eq('id', id).eq('owner', owner);
	if (error) throw new Error(error.message);
}
