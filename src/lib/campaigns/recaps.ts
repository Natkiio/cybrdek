import { supabase } from '#lib/supabase/client.ts';

export interface TimelineSession {
  id: string;
  starts_at: string;
  note: string;
  recap: { body: string; published_at: string | null } | null;
}

export async function listTimeline(campaignId: string): Promise<TimelineSession[]> {
  const sessions = await supabase().from('campaign_sessions').select('id,starts_at,note')
    .eq('campaign_id', campaignId).order('starts_at', { ascending: false });
  if (sessions.error) throw sessions.error;
  if (!sessions.data?.length) return [];
  const recaps = await supabase().from('session_recaps').select('session_id,body,published_at')
    .in('session_id', sessions.data.map((s) => s.id));
  if (recaps.error) throw recaps.error;
  const bySession = new Map((recaps.data ?? []).map((r) => [r.session_id, { body: r.body, published_at: r.published_at }]));
  return (sessions.data ?? []).map((s) => ({ ...s, recap: bySession.get(s.id) ?? null }));
}

export async function saveRecap(sessionId: string, body: string, publish: boolean, exists: boolean): Promise<string | null> {
  const row = { body: body.trim(), published_at: publish ? new Date().toISOString() : null };
  const result = exists
    ? await supabase().from('session_recaps').update(row).eq('session_id', sessionId).select('session_id')
    : await supabase().from('session_recaps').insert({ session_id: sessionId, ...row }).select('session_id');
  return result.error?.message ?? (result.data?.length ? null : 'Recap could not be saved.');
}
