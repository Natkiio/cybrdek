import { supabase } from '#lib/supabase/client.ts';

export type EventKind = 'deadline' | 'rent' | 'healing' | 'other';
export interface CalendarEvent {
  id: string;
  day_number: number;
  title: string;
  note: string;
  kind: EventKind;
}

export async function loadCalendar(campaignId: string): Promise<{ day: number; events: CalendarEvent[]; error: string | null }> {
  const [calendar, events] = await Promise.all([
    supabase().from('campaign_calendar').select('current_day').eq('campaign_id', campaignId).maybeSingle(),
    supabase().from('calendar_events').select('id,day_number,title,note,kind').eq('campaign_id', campaignId).order('day_number').order('id')
  ]);
  return {
    day: calendar.data?.current_day ?? 1,
    events: (events.data ?? []) as CalendarEvent[],
    error: calendar.error?.message ?? events.error?.message ?? null
  };
}

export async function setGameDay(campaignId: string, day: number): Promise<string | null> {
  const { error } = await supabase().rpc('set_game_day', { p_campaign: campaignId, p_day: day });
  return error?.message ?? null;
}

export async function saveCalendarEvent(campaignId: string, event: Omit<CalendarEvent, 'id'> & { id?: string }): Promise<string | null> {
  const fields = { campaign_id: campaignId, day_number: event.day_number, title: event.title.trim(), note: event.note.trim(), kind: event.kind };
  const { error } = event.id
    ? await supabase().from('calendar_events').update({ day_number: fields.day_number, title: fields.title, note: fields.note, kind: fields.kind }).eq('id', event.id).eq('campaign_id', campaignId)
    : await supabase().from('calendar_events').insert(fields);
  return error?.message ?? null;
}

export async function removeCalendarEvent(campaignId: string, id: string): Promise<string | null> {
  const { error } = await supabase().from('calendar_events').delete().eq('campaign_id', campaignId).eq('id', id);
  return error?.message ?? null;
}
