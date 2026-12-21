import { supabase } from '#lib/supabase/client.ts';
import { pointOnMap, type Size } from '#lib/map/types.ts';

export const PARTY_PIN_CATEGORIES = ['note', 'lead', 'danger', 'loot', 'other'] as const;
export type PartyPinCategory = (typeof PARTY_PIN_CATEGORIES)[number];
export const PARTY_PIN_LABELS: Record<PartyPinCategory, string> = {
  note: 'Note', lead: 'Lead', danger: 'Danger', loot: 'Loot', other: 'Other'
};

export interface PlayerPin {
  id: string;
  author_id: string;
  x: number;
  y: number;
  label: string;
  note: string;
  category: PartyPinCategory;
  lore_entry_id: string | null;
}
export type PlayerPinDraft = Pick<PlayerPin, 'x' | 'y' | 'label' | 'note' | 'category' | 'lore_entry_id'>;

export function pinProblems(pin: PlayerPinDraft, map: Size): string[] {
  const problems: string[] = [];
  if (!pin.label.trim() || pin.label.trim().length > 80) problems.push('Use a name of 1–80 characters.');
  if (pin.note.length > 500) problems.push('Keep the note under 500 characters.');
  if (!PARTY_PIN_CATEGORIES.includes(pin.category)) problems.push('Choose a category.');
  if (!pointOnMap([pin.x, pin.y], map)) problems.push('Put the pin on the map.');
  return problems;
}

export async function playerPinsEnabled(campaignId: string, isGm: boolean): Promise<boolean> {
  if (!isGm) {
    const { data, error } = await supabase().rpc('can_use_player_pins', { campaign: campaignId });
    return !error && data === true;
  }
  const { data, error } = await supabase().from('campaigns').select('player_pins_enabled').eq('id', campaignId).maybeSingle();
  return !error && data?.player_pins_enabled === true;
}

export async function setPlayerPinsEnabled(campaignId: string, enabled: boolean): Promise<string | null> {
  const { error } = await supabase().from('campaigns').update({ player_pins_enabled: enabled }).eq('id', campaignId);
  return error?.message ?? null;
}

export async function listPlayerPins(campaignId: string, mapId: string | null): Promise<PlayerPin[]> {
  const query = supabase().from('player_map_pins')
    .select('id,author_id,x,y,label,note,category,lore_entry_id').eq('campaign_id', campaignId);
  const { data, error } = await (mapId ? query.eq('map_id', mapId) : query.is('map_id', null));
  return error ? [] : (data ?? []) as PlayerPin[];
}

export async function savePlayerPin(campaignId: string, mapId: string | null, draft: PlayerPinDraft, id?: string): Promise<{ pin: PlayerPin } | { error: string }> {
  const values = { ...draft, label: draft.label.trim() };
  const table = supabase().from('player_map_pins');
  const { data, error } = await (id ? table.update(values).eq('id', id) : table.insert({ ...values, campaign_id: campaignId, map_id: mapId }))
    .select('id,author_id,x,y,label,note,category,lore_entry_id').single();
  return error ? { error: error.message } : { pin: data as PlayerPin };
}

export async function deletePlayerPin(id: string): Promise<string | null> {
  const { error } = await supabase().from('player_map_pins').delete().eq('id', id);
  return error?.message ?? null;
}
