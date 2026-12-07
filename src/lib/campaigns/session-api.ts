import { supabase } from '#lib/supabase/client.ts';
import type { Answer, Member, Rsvp, Session } from './sessions.ts';

export async function listSessions(campaignId: string): Promise<Session[]> {
	const { data, error } = await supabase().from('campaign_sessions')
		.select('id,campaign_id,starts_at,note').eq('campaign_id', campaignId).order('starts_at');
	if (error) throw error;
	return (data ?? []) as Session[];
}

export async function sessionParty(campaignId: string, sessionId: string): Promise<{ members: Member[]; answers: Rsvp[] }> {
	const [members, answers] = await Promise.all([
		supabase().from('campaign_members').select('user_id,display_name,role').eq('campaign_id', campaignId),
		supabase().from('session_rsvps').select('session_id,user_id,answer').eq('session_id', sessionId)
	]);
	if (members.error) throw members.error;
	if (answers.error) throw answers.error;
	return { members: (members.data ?? []) as Member[], answers: (answers.data ?? []) as Rsvp[] };
}

export async function setRsvp(sessionId: string, answer: Answer | null, hasAnswer: boolean): Promise<string | null> {
	const client = supabase();
	if (answer === null) {
		const { data, error } = await client.from('session_rsvps').delete().eq('session_id', sessionId).select('session_id');
		return error?.message ?? (data?.length ? null : 'Your answer could not be cleared. The session may have started.');
	}
	// The user_id default comes from auth.uid(); the column is not client-writable.
	const result = hasAnswer
		? await client.from('session_rsvps').update({ answer, updated_at: new Date().toISOString() }).eq('session_id', sessionId).select('session_id')
		: await client.from('session_rsvps').insert({ session_id: sessionId, answer }).select('session_id');
	return result.error?.message ?? (result.data?.length ? null : 'Your answer could not be saved. The session may have started.');
}

export async function saveSession(campaignId: string, startsAt: string, note: string, id?: string): Promise<string | null> {
	const table = supabase().from('campaign_sessions');
	const result = id
		? await table.update({ starts_at: startsAt, note, updated_at: new Date().toISOString() }).eq('id', id).eq('campaign_id', campaignId)
		: await table.insert({ campaign_id: campaignId, starts_at: startsAt, note });
	return result.error?.message ?? null;
}

export async function cancelSession(id: string): Promise<string | null> {
	const { error } = await supabase().from('campaign_sessions').delete().eq('id', id);
	return error?.message ?? null;
}
