// The battle table (#177), server side. Reads go through row-level security
// (players never receive hidden tokens); a move is one checked database call
// that refuses a stale view, so two live moves can't overwrite each other.
import { supabase } from '#lib/supabase/client.ts';
import type { Grid } from './grid.ts';

const TIMEOUT_MS = 10000;
export const POLL_MS = 30000;
export const MAX_TOKENS = 60;
export const MAX_SCENES = 20;
export const MAX_LABEL = 40;

// Black, red and white only (#101): tokens tell apart by their initials.
export const COLORS = ['red', 'white', 'grey', 'dark'] as const;
export type TokenColor = (typeof COLORS)[number];

export interface Scene {
	id: string;
	mapId: string;
	name: string;
	grid: Grid;
	active: boolean;
	/** Fog of war (#179): players see only revealed areas and the tokens in them. */
	fog: boolean;
}

/** A revealed rectangle on a fogged scene, in map pixels. */
export interface Reveal {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
}
export const MAX_REVEALS = 100;

export interface Token {
	id: string;
	sceneId: string;
	label: string;
	ownerId: string | null;
	characterId: string | null;
	x: number;
	y: number;
	size: number;
	color: TokenColor;
	hidden: boolean;
	revision: number;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const signal = () => AbortSignal.timeout(TIMEOUT_MS);

/** Plain words for what the database refused. */
export function tableError(error: { code?: string; message?: string } | null): string {
	switch (error?.code) {
		case '42501': return 'Only the GM can do that.';
		case '23514': return `${error.message ?? 'That was not accepted'}`.replace(/\.?$/, '.');
		case 'P0010': return 'Someone else moved that token first. The table has been refreshed.';
		default: return 'The battle table needs a connection. Try again.';
	}
}

const sceneOf = (row: Record<string, unknown>): Scene => ({
	id: row.id as string,
	mapId: row.map_id as string,
	name: row.name as string,
	grid: { size: Number(row.grid_size), x: Number(row.grid_x), y: Number(row.grid_y) },
	active: row.active === true,
	fog: row.fog === true
});

const tokenOf = (row: Record<string, unknown>): Token => ({
	id: row.id as string,
	sceneId: row.scene_id as string,
	label: row.label as string,
	ownerId: (row.owner_id as string | null) ?? null,
	characterId: (row.character_id as string | null) ?? null,
	x: Number(row.x),
	y: Number(row.y),
	size: Number(row.size),
	color: (COLORS as readonly string[]).includes(row.color as string) ? (row.color as TokenColor) : 'red',
	hidden: row.hidden === true,
	revision: Number(row.revision)
});

export async function loadScenes(campaignId: string): Promise<Result<Scene[]>> {
	const { data, error } = await supabase().from('vtt_scenes').select('id, map_id, name, grid_size, grid_x, grid_y, active, fog')
		.eq('campaign_id', campaignId).order('created_at').abortSignal(signal());
	return error ? { ok: false, error: tableError(error) } : { ok: true, value: (data ?? []).map(sceneOf) };
}

export async function loadTokens(sceneId: string): Promise<Result<Token[]>> {
	const { data, error } = await supabase().from('vtt_tokens')
		.select('id, scene_id, label, owner_id, character_id, x, y, size, color, hidden, revision')
		.eq('scene_id', sceneId).order('label').abortSignal(signal());
	return error ? { ok: false, error: tableError(error) } : { ok: true, value: (data ?? []).map(tokenOf) };
}

export async function loadReveals(sceneId: string): Promise<Result<Reveal[]>> {
	const { data, error } = await supabase().from('vtt_reveals').select('id, x, y, w, h')
		.eq('scene_id', sceneId).order('created_at').abortSignal(signal());
	return error ? { ok: false, error: tableError(error) }
		: { ok: true, value: (data ?? []).map((r) => ({ id: r.id as string, x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) })) };
}

const done = (error: { code?: string; message?: string } | null): string | null => (error ? tableError(error) : null);

export async function createScene(campaignId: string, mapId: string, name: string, grid: Grid): Promise<Result<string>> {
	const { data, error } = await supabase().from('vtt_scenes')
		.insert({ campaign_id: campaignId, map_id: mapId, name: name.trim(), grid_size: grid.size, grid_x: grid.x, grid_y: grid.y })
		.select('id').single();
	return error ? { ok: false, error: tableError(error) } : { ok: true, value: data.id as string };
}

export async function updateScene(sceneId: string, name: string, grid: Grid): Promise<string | null> {
	const { error } = await supabase().from('vtt_scenes')
		.update({ name: name.trim(), grid_size: grid.size, grid_x: grid.x, grid_y: grid.y }).eq('id', sceneId);
	return done(error);
}

/** Turn fog of war on or off for a scene (the GM only). */
export async function setFog(sceneId: string, fog: boolean): Promise<string | null> {
	const { error } = await supabase().from('vtt_scenes').update({ fog }).eq('id', sceneId);
	return done(error);
}

export async function addReveal(campaignId: string, sceneId: string, area: Omit<Reveal, 'id'>): Promise<string | null> {
	const { error } = await supabase().from('vtt_reveals')
		.insert({ scene_id: sceneId, campaign_id: campaignId, x: area.x, y: area.y, w: area.w, h: area.h });
	return done(error);
}

/** Cover one revealed area again, or all of them with no id. */
export async function coverAgain(sceneId: string, revealId?: string): Promise<string | null> {
	let query = supabase().from('vtt_reveals').delete().eq('scene_id', sceneId);
	if (revealId) query = query.eq('id', revealId);
	const { error } = await query;
	return done(error);
}

export async function removeScene(sceneId: string): Promise<string | null> {
	const { error } = await supabase().from('vtt_scenes').delete().eq('id', sceneId);
	return done(error);
}

/** Put a scene on the table for everyone, or clear the table with null. */
export async function setActiveScene(campaignId: string, sceneId: string | null): Promise<string | null> {
	const { error } = await supabase().rpc('vtt_set_active_scene', { campaign: campaignId, scene: sceneId });
	return done(error);
}

export interface NewToken {
	label: string;
	x: number;
	y: number;
	size?: number;
	color?: TokenColor;
	hidden?: boolean;
	ownerId?: string | null;
	characterId?: string | null;
}

export async function placeTokens(campaignId: string, sceneId: string, tokens: NewToken[]): Promise<string | null> {
	if (tokens.length === 0) return null;
	const { error } = await supabase().from('vtt_tokens').insert(tokens.map((t) => ({
		scene_id: sceneId,
		campaign_id: campaignId,
		label: t.label.trim().slice(0, MAX_LABEL),
		x: t.x,
		y: t.y,
		size: t.size ?? 1,
		color: t.color ?? 'red',
		hidden: t.hidden ?? false,
		owner_id: t.ownerId ?? null,
		character_id: t.characterId ?? null
	})));
	return done(error);
}

export async function updateToken(tokenId: string, change: Partial<Pick<Token, 'label' | 'size' | 'color' | 'hidden'>>): Promise<string | null> {
	const { error } = await supabase().from('vtt_tokens').update(change).eq('id', tokenId);
	return done(error);
}

export async function removeToken(tokenId: string): Promise<string | null> {
	const { error } = await supabase().from('vtt_tokens').delete().eq('id', tokenId);
	return done(error);
}

/**
 * Move a token from the revision this screen last saw. `conflict` means
 * someone else moved it first: refetch and show where it really is.
 */
export async function moveToken(token: Token, x: number, y: number):
	Promise<{ ok: true; revision: number } | { ok: false; conflict: boolean; error: string }> {
	const { data, error } = await supabase()
		.rpc('vtt_move_token', { token: token.id, x, y, seen: token.revision }).abortSignal(signal());
	if (!error) return { ok: true, revision: Number(data) };
	return { ok: false, conflict: error.code === 'P0010', error: tableError(error) };
}

/**
 * Call `refresh` whenever the table may have changed: Realtime for scene or
 * token changes in this campaign (RLS still decides what each viewer gets),
 * plus a slow poll and a refetch on returning to the tab. Returns a stop function.
 */
export function watchTable(campaignId: string, refresh: () => void): () => void {
	const client = supabase();
	const filter = `campaign_id=eq.${campaignId}`;
	// Many moves can arrive at once: refetch once for a burst.
	let pending: ReturnType<typeof setTimeout> | undefined;
	const soon = () => {
		clearTimeout(pending);
		pending = setTimeout(refresh, 120);
	};
	const channel = client
		.channel(`vtt:${campaignId}`)
		// Only a per-campaign tick travels: the refetch goes through RLS, so a
		// hidden or deleted token just vanishes and its id never reaches players.
		.on('postgres_changes', { event: '*', schema: 'public', table: 'vtt_table_signals', filter }, soon)
		.subscribe((status) => {
			if (status === 'SUBSCRIBED') soon();
		});
	const poll = setInterval(() => {
		if (document.visibilityState === 'visible') refresh();
	}, POLL_MS);
	const onVisible = () => {
		if (document.visibilityState === 'visible') refresh();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearTimeout(pending);
		clearInterval(poll);
		document.removeEventListener('visibilitychange', onVisible);
		void client.removeChannel(channel);
	};
}
