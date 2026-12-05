import { supabase } from '#lib/supabase/client.ts';
import { validateMessage, type CampaignMessage } from './logic.ts';

const FIELDS = 'id,campaign_id,sender,recipient,from_label,body,image_path,created_at,read_at';
const BUCKET = 'campaign-message-images';

/** The pop-up runs on every page: an unexpected reply must never crash one. */
const asList = <T>(data: unknown): T[] => (Array.isArray(data) ? (data as T[]) : []);

export interface MessageRecipient { user_id: string; display_name: string | null }

export async function listRecipients(campaignId: string): Promise<MessageRecipient[]> {
	const { data, error } = await supabase().from('campaign_members').select('user_id,display_name')
		.eq('campaign_id', campaignId).eq('role', 'player').order('display_name');
	if (error) throw new Error(error.message);
	// Only rows that name a player; a malformed one must never break the GM's page.
	return asList<Partial<MessageRecipient>>(data)
		.filter((row): row is MessageRecipient => typeof row.user_id === 'string');
}

export async function listSent(campaignId: string): Promise<CampaignMessage[]> {
	const { data, error } = await supabase().from('campaign_messages').select(FIELDS)
		.eq('campaign_id', campaignId).order('created_at', { ascending: false });
	if (error) throw new Error(error.message);
	return asList<CampaignMessage>(data);
}

export async function listReceived(userId: string): Promise<CampaignMessage[]> {
	const { data, error } = await supabase().from('campaign_messages').select(FIELDS)
		.eq('recipient', userId).order('created_at', { ascending: false });
	if (error) throw new Error(error.message);
	return asList<CampaignMessage>(data);
}

export async function sendMessage(campaignId: string, recipient: string, from: string, body: string, image: File | null): Promise<CampaignMessage> {
	const problem = validateMessage(recipient, from, body, image);
	if (problem) throw new Error(problem);
	const id = crypto.randomUUID();
	const imagePath = image ? `${campaignId}/${id}` : null;
	if (image && imagePath) {
		const { error: uploadError } = await supabase().storage.from(BUCKET).upload(imagePath, image, { contentType: image.type });
		if (uploadError) throw new Error('The image could not be uploaded. Try again.');
	}
	const { data, error } = await supabase().from('campaign_messages')
		.insert({ id, campaign_id: campaignId, recipient, from_label: from.trim(), body: body.trim(), image_path: imagePath })
		.select(FIELDS).single();
	if (error || !data) {
		if (imagePath) await supabase().storage.from(BUCKET).remove([imagePath]);
		throw new Error(error?.message ?? 'Could not send the message.');
	}
	return data as CampaignMessage;
}

export async function markRead(id: string, recipient: string): Promise<void> {
	const { error } = await supabase().from('campaign_messages')
		.update({ read_at: new Date().toISOString() }).eq('id', id).eq('recipient', recipient);
	if (error) throw new Error(error.message);
}

export async function messageImage(path: string): Promise<string> {
	const { data, error } = await supabase().storage.from(BUCKET).download(path);
	if (error || !data) throw new Error('Could not load the message image.');
	return URL.createObjectURL(data);
}

/** A notice is only a cue to refetch through RLS; never trust payload contents. */
export function watchMessages(userId: string, refresh: () => void): () => void {
	const client = supabase();
	const channel = client.channel(`messages:${userId}:${crypto.randomUUID()}`)
		.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'campaign_messages', filter: `recipient=eq.${userId}` }, refresh)
		.subscribe((status) => { if (status === 'SUBSCRIBED') refresh(); });
	return () => { void client.removeChannel(channel); };
}
