import { supabase } from '#lib/supabase/client.ts';

export type EventKind = 'deadline' | 'rent' | 'healing' | 'other';
export interface CalendarEvent {
  id: string;
  event_date: string;
  title: string;
  note: string;
  kind: EventKind;
}

/** ISO in-game date; null until the GM sets Day 1. Read errors reject. */
export async function campaignToday(campaignId: string): Promise<string | null> {
  const { data, error } = await supabase().from('campaign_calendar').select('game_date').eq('campaign_id', campaignId).maybeSingle();
  if (error) throw error;
  return data?.game_date ?? null;
}

export async function loadCalendar(campaignId: string): Promise<{ startDate: string | null; gameDate: string | null; events: CalendarEvent[]; error: string | null }> {
  const [calendar, events] = await Promise.all([
    supabase().from('campaign_calendar').select('start_date,game_date').eq('campaign_id', campaignId).maybeSingle(),
    supabase().from('calendar_events').select('id,event_date,title,note,kind').eq('campaign_id', campaignId).order('event_date').order('id')
  ]);
  return {
    startDate: calendar.data?.start_date ?? null,
    gameDate: calendar.data?.game_date ?? null,
    events: (events.data ?? []) as CalendarEvent[],
    error: calendar.error?.message ?? events.error?.message ?? null
  };
}

export async function setGameDate(campaignId: string, date: string): Promise<string | null> {
  const { error } = await supabase().rpc('set_game_date', { p_campaign: campaignId, p_date: date });
  return error?.message ?? null;
}

export async function setCampaignStart(campaignId: string, date: string): Promise<string | null> {
  const { error } = await supabase().rpc('set_campaign_start', { p_campaign: campaignId, p_date: date });
  return error?.message ?? null;
}

export async function saveCalendarEvent(campaignId: string, event: Omit<CalendarEvent, 'id'> & { id?: string }): Promise<string | null> {
  const fields = { campaign_id: campaignId, event_date: event.event_date, title: event.title.trim(), note: event.note.trim(), kind: event.kind };
  const { error } = event.id
    ? await supabase().from('calendar_events').update({ event_date: fields.event_date, title: fields.title, note: fields.note, kind: fields.kind }).eq('id', event.id).eq('campaign_id', campaignId)
    : await supabase().from('calendar_events').insert(fields);
  return error?.message ?? null;
}

export async function removeCalendarEvent(campaignId: string, id: string): Promise<string | null> {
  const { error } = await supabase().from('calendar_events').delete().eq('campaign_id', campaignId).eq('id', id);
  return error?.message ?? null;
}
