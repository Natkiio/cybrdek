import type { NpcInput } from '#lib/combat/encounter.ts';

export interface NpcSheet extends NpcInput {
	id: string;
	owner_id: string;
	campaign_id: string | null;
	role: string;
	notes: string;
	weapons: string;
	skills: string;
	created_at: string;
	updated_at: string;
}

export type NpcDraft = NpcInput & Pick<NpcSheet, 'campaign_id' | 'role' | 'notes' | 'weapons' | 'skills'>;

export const blankNpc = (campaignId: string | null = null): NpcDraft => ({
	name: '', role: '', notes: '', ref: 6, hp: 30, spHead: 0, spBody: 0,
	weapons: '', skills: '', campaign_id: campaignId
});

export function validateNpc(draft: NpcDraft): string | null {
	if (!draft.name.trim() || draft.name.length > 60) return 'Name must be 1–60 characters.';
	for (const [label, value, max] of [
		['Role', draft.role, 120], ['Notes', draft.notes, 4000],
		['Weapons', draft.weapons, 1000], ['Skills', draft.skills, 1000]
	] as const) if (value.length > max) return `${label} must be ${max} characters or fewer.`;
	for (const [label, value, min, max] of [
		['REF', draft.ref, 0, 20], ['HP', draft.hp, 1, 200],
		['SP head', draft.spHead, 0, 30], ['SP body', draft.spBody, 0, 30]
	] as const) if (!Number.isInteger(value) || value < min || value > max)
		return `${label} must be a whole number from ${min} to ${max}.`;
	return null;
}

export function combatInput(sheet: NpcSheet): NpcInput {
	return { name: sheet.name, ref: sheet.ref, hp: sheet.hp, spHead: sheet.spHead, spBody: sheet.spBody };
}
