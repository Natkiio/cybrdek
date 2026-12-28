<script lang="ts">
	// The battle table (#177) for one account in one campaign. The page keys
	// this component by both, so switching either starts it clean: nothing from
	// another table (hidden tokens included) can stay on screen.
	import { untrack } from 'svelte';
	import BattleBoard from './BattleBoard.svelte';
	import VttGmPanel from './VttGmPanel.svelte';
	import VttFogPanel from './VttFogPanel.svelte';
	import { myRole } from '#lib/campaigns/api.ts';
	import { listParty, type PartyMember } from '#lib/campaigns/party.ts';
	import { listMaps, loadMapDefinition, type CampaignMap } from '#lib/map/campaign-maps.ts';
	import {
		addReveal, coverAgain, createScene, loadReveals, loadScenes, setFog, type Reveal, loadTokens, moveToken, placeTokens, removeScene, removeToken, setActiveScene,
		updateScene, updateToken, watchTable, type NewToken, type Scene, type Token
	} from '#lib/vtt/api.ts';
	import type { Grid } from '#lib/vtt/grid.ts';
	import { WEAPON_TYPES, gearOf, type GearItem } from '#lib/rulesets/red/gear.ts';
	import { METRES_PER_SQUARE, hasRange, rangeDv, type FireMode } from '#lib/rulesets/red/range.ts';
	import { getCharacter } from '#lib/storage/characters.ts';

	let { campaignId, userId }: { campaignId: string; userId: string } = $props();

	let role = $state<'gm' | 'player' | null | 'unknown'>('unknown');
	let scenes = $state.raw<Scene[]>([]);
	let tokens = $state.raw<Token[]>([]);
	let reveals = $state.raw<Reveal[]>([]);
	let revealing = $state(false);
	let maps = $state.raw<CampaignMap[]>([]);
	let party = $state.raw<PartyMember[]>([]);
	let viewingId = $state<string | undefined>(); // the GM can prepare a scene that isn't on the table
	let selectedId = $state<string | undefined>();
	let draftGrid = $state<Grid | undefined>();
	let image = $state<{ url: string; width: number; height: number } | null>(null);
	let imageMissing = $state(false);
	let loaded = $state(false);
	let status = $state('');
	let busy = $state(false);

	const isGm = $derived(role === 'gm');
	const scene = $derived(
		(isGm ? scenes.find((s) => s.id === viewingId) : undefined) ?? scenes.find((s) => s.active)
	);
	const selected = $derived(tokens.find((t) => t.id === selectedId));
	const mine = $derived(tokens.filter((t) => t.ownerId === userId && !t.hidden));

	// ---- the ruler's range readout (#178) ----
	let measuring = $state(false);
	let rangeType = $state(''); // a WeaponType id, or '' for distance only
	let fireMode = $state<FireMode>('single');
	let myWeapons = $state.raw<GearItem[]>([]);
	const rangedTypes = WEAPON_TYPES.filter((w) => hasRange(w.id));
	const canAutofire = $derived(hasRange(rangeType, 'autofire'));

	// The ranged weapons on your own characters' sheets on this device, listed first.
	const myCharacterIds = $derived([...new Set(mine.map((t) => t.characterId).filter((id): id is string => !!id))].join(','));
	$effect(() => {
		const ids = myCharacterIds ? myCharacterIds.split(',') : [];
		let stale = false;
		void Promise.all(ids.map((id) => getCharacter(id))).then((sheets) => {
			if (stale) return;
			myWeapons = sheets.flatMap((c) => (c ? gearOf(c.extra) : []))
				.filter((g) => g.kind === 'weapon' && hasRange(g.weaponType));
		});
		return () => { stale = true; };
	});

	function describe(squares: number) {
		const metres = squares * METRES_PER_SQUARE;
		let text = `${squares} SQ · ${metres} M`;
		if (rangeType) {
			const mode = canAutofire ? fireMode : 'single';
			const dv = rangeDv(rangeType, metres, mode);
			text += dv === null ? ' · OUT OF RANGE' : ` · DV ${dv}${mode === 'autofire' ? ' AUTOFIRE' : ''}`;
		}
		return text;
	}

	const canMove = (token: Token) => isGm || (token.ownerId === userId && !token.hidden);

	// Only the newest load may change what's shown.
	let request = 0;
	async function refresh() {
		const current = ++request;
		const listed = await loadScenes(campaignId);
		if (current !== request) return;
		if (!listed.ok) {
			status = listed.error;
			// A player's screen never keeps what may no longer be theirs to see.
			if (!isGm) {
				scenes = [];
				tokens = [];
				reveals = [];
			}
			return;
		}
		const showing = (isGm ? listed.value.find((s) => s.id === viewingId) : undefined) ?? listed.value.find((s) => s.active);
		const [got, areas] = showing
			? await Promise.all([
				loadTokens(showing.id),
				showing.fog ? loadReveals(showing.id) : Promise.resolve({ ok: true as const, value: [] as Reveal[] })
			])
			: [{ ok: true as const, value: [] as Token[] }, { ok: true as const, value: [] as Reveal[] }];
		if (current !== request) return;
		// Scene, tokens and revealed areas change together, so one scene never shows
		// another's tokens. If either read fails, show neither (the two reads can
		// straddle a change): no tokens, and under fog everything covered.
		const both = got.ok && areas.ok;
		scenes = listed.value;
		tokens = both ? got.value : [];
		reveals = both ? areas.value : [];
		status = !got.ok ? got.error : !areas.ok ? areas.error : status;
		loaded = true;
	}

	$effect(() => {
		void myRole(campaignId, userId).then((r) => {
			role = r;
			if (r === 'gm') {
				void listMaps(campaignId).then((list) => { if (!('error' in list)) maps = list; });
				void listParty(campaignId).then((list) => { if (!('error' in list)) party = list; });
			}
			void refresh();
		});
		return watchTable(campaignId, () => void refresh());
	});

	// Only the map's id, not the scene object: every refetch makes a new scene
	// object, and that must not reload the image or reset the viewer's zoom.
	const sceneMapId = $derived(scene?.mapId);

	// The scene's map image; released when the map changes or the table closes.
	$effect(() => {
		const mapId = sceneMapId;
		image = null;
		imageMissing = false;
		if (!mapId) return;
		let release: (() => void) | undefined;
		let stale = false;
		void (async () => {
			let map = untrack(() => maps.find((m) => m.id === mapId));
			if (!map) {
				const list = await listMaps(campaignId);
				map = 'error' in list ? undefined : list.find((m) => m.id === mapId);
			}
			const loadedMap = map ? await loadMapDefinition(campaignId, map) : null;
			if (stale) return loadedMap?.release();
			if (!loadedMap) {
				imageMissing = true;
				return;
			}
			release = loadedMap.release;
			image = { url: loadedMap.definition.detailImageUrl ?? loadedMap.definition.imageUrl, width: map!.width, height: map!.height };
		})();
		return () => {
			stale = true;
			release?.();
		};
	});

	// The grid being lined up starts from the saved one whenever the scene changes.
	let gridFor = '';
	$effect(() => {
		const s = scene;
		if (!s) {
			draftGrid = undefined;
			gridFor = '';
		} else if (s.id !== gridFor) {
			draftGrid = { ...s.grid };
			gridFor = s.id;
			selectedId = undefined;
		}
	});

	/** Run a GM change: busy while it runs, then refetch. */
	async function run(work: () => Promise<string | null>, done = '') {
		if (busy) return;
		busy = true;
		status = '';
		try {
			status = (await work()) ?? done;
		} finally {
			busy = false;
			void refresh();
		}
	}

	async function moved(token: Token, x: number, y: number) {
		// Show it where it was dropped straight away; the server has the last word.
		tokens = tokens.map((t) => (t.id === token.id ? { ...t, x, y } : t));
		const result = await moveToken(token, x, y);
		if (result.ok) {
			tokens = tokens.map((t) => (t.id === token.id ? { ...t, revision: Math.max(t.revision, result.revision) } : t));
			status = '';
		} else {
			status = result.error;
			void refresh();
		}
	}

	const grid = $derived(isGm && draftGrid ? draftGrid : scene?.grid);
	const fogView = $derived(scene?.fog ? { reveals, gm: isGm } : null);
	// Revealing and measuring both use one finger on the board: one at a time.
	$effect(() => { if (revealing) measuring = false; });
	$effect(() => { if (measuring) revealing = false; });
	$effect(() => { if (!scene?.fog || !isGm) revealing = false; });
	// Not through run(): a GM tapping square after square must not lose taps while one saves.
	async function reveal(area: Omit<Reveal, 'id'>) {
		const sceneId = scene?.id;
		if (!sceneId) return;
		const error = await addReveal(campaignId, sceneId, area);
		if (error) status = error;
		void refresh();
	}

	// On a phone the GM controls sit below the board: bring it back into view to reveal.
	let boardArea = $state<HTMLDivElement>();
	$effect(() => { if (revealing) boardArea?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
</script>

<div class="table" class:gm={isGm}>
	<div class="board-area" bind:this={boardArea}>
		{#if scene && image && grid}
			<BattleBoard imageUrl={image.url} width={image.width} height={image.height} {grid} {tokens}
				bind:selectedId bind:measuring {canMove} onmove={moved} {describe}
				fog={fogView} {revealing} onreveal={reveal} />
		{:else if scene && imageMissing}
			<p class="empty">The map for “{scene.name}” can't be loaded. Check your connection.</p>
		{:else if scene}
			<p class="empty">Loading {scene.name}…</p>
		{:else if loaded || role === null}
			<p class="empty">{isGm ? 'No scene open. Make one or open one in the GM controls.' : role === null ? 'Join this campaign to see its battle table.' : 'No battle map on the table yet. The GM puts one there.'}</p>
		{:else}
			<p class="empty">Loading the battle table…</p>
		{/if}
	</div>

	<aside class="side">
		{#if scene}
			<h1>{scene.name}{#if isGm && !scene.active}<span class="dim"> · not on the table</span>{/if}</h1>
		{:else}
			<!-- No scene yet: hidden, so the empty board keeps its space but screen readers get the page's name (#214). -->
			<h1 class="sr-only">BATTLE</h1>
		{/if}
		<p class="status" role="status">{status}</p>
		{#if !isGm && mine.length}
			<p class="dim small">Your token: tap it, then tap a square. Or drag it. On a keyboard, Tab to it and use the arrow keys.</p>
		{/if}
		{#if measuring}
			<fieldset class="range">
				<legend>RANGE</legend>
				<label>
					<span>Weapon</span>
					<select bind:value={rangeType}>
						<option value="">Distance only</option>
						{#if myWeapons.length}
							<optgroup label="Your weapons">
								{#each myWeapons as weapon (weapon.id)}
									<option value={weapon.weaponType}>{weapon.name}</option>
								{/each}
							</optgroup>
						{/if}
						<optgroup label="Weapon types">
							{#each rangedTypes as type (type.id)}
								<option value={type.id}>{type.name}{type.id === 'shotgun' ? ' (slug)' : ''}</option>
							{/each}
						</optgroup>
					</select>
				</label>
				{#if canAutofire}
					<label class="check"><input type="checkbox" checked={fireMode === 'autofire'}
						onchange={(e) => (fireMode = e.currentTarget.checked ? 'autofire' : 'single')} /> Autofire</label>
				{/if}
				<p class="dim small">A square is 2 m; a diagonal counts as one square.</p>
			</fieldset>
		{/if}
		{#if isGm}
			<VttGmPanel {maps} {scenes} {scene} {tokens} {party} {selected} {busy} bind:grid={draftGrid}
				onview={(id) => { viewingId = id; void refresh(); }}
				oncreate={(mapId, name) => run(async () => {
					const made = await createScene(campaignId, mapId, name, { size: 70, x: 0, y: 0 });
					if (!made.ok) return made.error;
					viewingId = made.value;
					return null;
				}, 'Scene made. Line the grid up, add tokens, then put it on the table.')}
				onactivate={(id) => run(() => setActiveScene(campaignId, id), id ? 'On the table for everyone.' : 'The table is clear.')}
				onremoveScene={(id) => run(async () => {
					if (viewingId === id) viewingId = undefined;
					return removeScene(id);
				}, 'Scene deleted.')}
				onsaveGrid={(g) => run(() => updateScene(scene!.id, scene!.name, g), 'Grid saved.')}
				onplace={(list: NewToken[]) => run(() => placeTokens(campaignId, scene!.id, list))}
				onupdate={(token, change) => run(() => updateToken(token.id, change))}
				onremoveToken={(token) => run(async () => {
					selectedId = undefined;
					return removeToken(token.id);
				}, `${token.label} removed.`)} />
			{#if scene}
				<VttFogPanel fog={scene.fog} {reveals} {busy} bind:revealing
					onfog={(on) => run(() => setFog(scene!.id, on), on ? 'Fog on: players see only what you reveal.' : 'Fog off: players see the whole map.')}
					oncover={(id) => run(() => coverAgain(scene!.id, id), id ? 'Covered again.' : 'Everything covered again.')}
					onrevealAll={() => image && run(() => addReveal(campaignId, scene!.id, { x: 0, y: 0, w: image!.width, h: image!.height }), 'The whole map is revealed.')} />
			{/if}
		{/if}
	</aside>
</div>

<style>
	.table { display: grid; grid-template-rows: minmax(55vh, 1fr) auto; gap: 0.75rem; min-height: calc(100dvh - 7rem); }
	.board-area { position: relative; min-height: 55vh; border: 1px solid var(--frame-dim); background: var(--bg-0); }
	.empty { padding: 1rem; color: var(--muted); }
	.side { display: grid; align-content: start; gap: 0.4rem; padding: 0 1rem 1rem; min-width: 0; }
	h1 { margin: 0; font-family: var(--f-label); font-size: 0.85rem; color: var(--value); letter-spacing: 0.06em; }
	.status { min-height: 1.2em; margin: 0; color: var(--red-soft); }
	.dim { color: var(--muted); }
	.small { font-size: 0.8rem; }
	.range { display: grid; gap: 0.4rem; margin: 0; padding: 0.5rem 0.75rem 0.6rem; border: 1px solid var(--frame-dim); min-width: 0; }
	.range legend { font-family: var(--f-label); font-size: 0.75rem; color: var(--muted); letter-spacing: 0.08em; }
	.range label { display: grid; gap: 0.2rem; }
	.range label.check { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; }
	.range select { min-height: 44px; max-width: 100%; }
	.range p { margin: 0; }
	@media (min-width: 900px) {
		.table { grid-template-columns: minmax(0, 1fr) 24rem; grid-template-rows: 1fr; height: calc(100dvh - 7rem); }
		.board-area { min-height: 0; }
		.side { overflow-y: auto; padding: 0 0.5rem 1rem 0; }
	}
</style>
