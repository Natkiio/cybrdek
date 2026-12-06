import { supabase } from '#lib/supabase/client.ts';
import { validateNpc, type NpcDraft, type NpcSheet } from './logic.ts';

const columns = 'id,owner_id,campaign_id,name,role,notes,ref,hp,sp_head,sp_body,weapons,skills,created_at,updated_at';
type Row = Omit<NpcSheet, 'spHead' | 'spBody'> & { sp_head: number; sp_body: number };
const fromRow = (row: Row): NpcSheet => ({ ...row, spHead: row.sp_head, spBody: row.sp_body });
const toRow = (draft: NpcDraft) => ({
	name: draft.name.trim(), campaign_id: draft.campaign_id, role: draft.role,
	notes: draft.notes, ref: draft.ref, hp: draft.hp, sp_head: draft.spHead,
	sp_body: draft.spBody, weapons: draft.weapons, skills: draft.skills
});

export async function listNpcs(owner: string): Promise<NpcSheet[]> {
	const { data, error } = await supabase().from('gm_npcs').select(columns)
		.eq('owner_id', owner).order('updated_at', { ascending: false });
	if (error) throw new Error(error.message);
	return ((data ?? []) as Row[]).map(fromRow);
}

export async function createNpc(draft: NpcDraft): Promise<NpcSheet> {
	const problem = validateNpc(draft);
	if (problem) throw new Error(problem);
	const { data, error } = await supabase().from('gm_npcs').insert(toRow(draft)).select(columns).single();
	if (error || !data) throw new Error(error?.message ?? 'Could not create NPC.');
	return fromRow(data as Row);
}

export async function saveNpc(owner: string, id: string, draft: NpcDraft): Promise<NpcSheet> {
	const problem = validateNpc(draft);
	if (problem) throw new Error(problem);
	const { data, error } = await supabase().from('gm_npcs').update({ ...toRow(draft), updated_at: new Date().toISOString() })
		.eq('owner_id', owner).eq('id', id).select(columns).single();
	if (error || !data) throw new Error(error?.message ?? 'Could not save NPC.');
	return fromRow(data as Row);
}

export async function deleteNpc(owner: string, id: string): Promise<void> {
	const { error } = await supabase().from('gm_npcs').delete().eq('owner_id', owner).eq('id', id);
	if (error) throw new Error(error.message);
}
