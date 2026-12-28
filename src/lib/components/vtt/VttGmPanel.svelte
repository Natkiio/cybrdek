<script lang="ts">
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	// The GM's side of the battle table (#177): scenes made from the campaign's
	// uploaded maps, the grid lined up with the map, and tokens.
	import type { CampaignMap } from '#lib/map/campaign-maps.ts';
	import type { PartyMember } from '#lib/campaigns/party.ts';
	import { COLORS, MAX_LABEL, MAX_TOKENS, type Scene, type Token, type TokenColor, type NewToken } from '#lib/vtt/api.ts';
	import { normaliseOffset, snap, validGrid, type Grid } from '#lib/vtt/grid.ts';

	let {
		maps,
		scenes,
		scene,
		tokens,
		party,
		selected,
		busy,
		grid = $bindable(),
		onview,
		oncreate,
		onactivate,
		onremoveScene,
		onsaveGrid,
		onplace,
		onupdate,
		onremoveToken
	}: {
		maps: readonly CampaignMap[];
		scenes: readonly Scene[];
		scene: Scene | undefined;
		tokens: readonly Token[];
		party: readonly PartyMember[];
		selected: Token | undefined;
		busy: boolean;
		/** The grid being lined up; the board previews it before it's saved. */
		grid: Grid | undefined;
		onview: (sceneId: string) => void;
		oncreate: (mapId: string, name: string) => void;
		onactivate: (sceneId: string | null) => void;
		onremoveScene: (sceneId: string) => void;
		onsaveGrid: (grid: Grid) => void;
		onplace: (tokens: NewToken[]) => void;
		onupdate: (token: Token, change: Partial<Pick<Token, 'label' | 'size' | 'color' | 'hidden'>>) => void;
		onremoveToken: (token: Token) => void;
	} = $props();

	let newMap = $state('');
	let newName = $state('');
	let tokenLabel = $state('');
	let tokenColor = $state<TokenColor>('red');
	let tokenSize = $state(1);
	let tokenHidden = $state(false);
	let confirmScene = $state<string | null>(null);
	let confirmToken = $state(false);

	const mapOf = (id: string) => maps.find((m) => m.id === id);
	const map = $derived(scene ? mapOf(scene.mapId) : undefined);
	const gridProblem = $derived(grid ? validGrid(grid) : null);
	const gridChanged = $derived(!!scene && !!grid && (grid.size !== scene.grid.size || grid.x !== scene.grid.x || grid.y !== scene.grid.y));

	// Party characters not yet on this scene, keyed "<user id>/<character id>".
	const onScene = $derived(new Set(tokens.map((t) => `${t.ownerId}/${t.characterId}`)));
	const missing = $derived(party.filter((p) => !onScene.has(p.key)));

	/** Free squares near the map's centre, for new tokens to land on. */
	function spots(count: number, size = 1): { x: number; y: number }[] {
		if (!scene || !map) return [];
		const g = grid ?? scene.grid;
		const centre = snap(g, map.width / 2, map.height / 2, size);
		const taken = new Set(tokens.map((t) => `${t.x},${t.y}`));
		const out: { x: number; y: number }[] = [];
		for (let ring = 0; out.length < count && ring < 40; ring++) {
			for (let dx = -ring; dx <= ring && out.length < count; dx++) {
				for (let dy = -ring; dy <= ring && out.length < count; dy++) {
					if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
					const x = centre.x + dx * g.size * size;
					const y = centre.y + dy * g.size * size;
					if (x < 0 || y < 0 || x > map.width || y > map.height || taken.has(`${x},${y}`)) continue;
					taken.add(`${x},${y}`);
					out.push({ x, y });
				}
			}
		}
		return out;
	}

	function addParty() {
		const at = spots(missing.length);
		onplace(missing.slice(0, at.length).map((p, i) => {
			const [ownerId, ...rest] = p.key.split('/');
			return { label: p.name, ownerId, characterId: rest.join('/'), color: 'white', ...at[i] };
		}));
	}

	function addToken(event: SubmitEvent) {
		event.preventDefault();
		const [at] = spots(1, tokenSize);
		if (!at || !tokenLabel.trim()) return;
		onplace([{ label: tokenLabel, color: tokenColor, size: tokenSize, hidden: tokenHidden, ...at }]);
		tokenLabel = '';
	}

	function create(event: SubmitEvent) {
		event.preventDefault();
		if (!newMap || !newName.trim()) return;
		oncreate(newMap, newName);
		newName = '';
	}

	const nudge = (axis: 'x' | 'y', by: number) => {
		if (!grid) return;
		grid = { ...grid, [axis]: normaliseOffset(Math.round((grid[axis] + by) * 10) / 10, grid.size) };
	};
	const resize = (by: number) => {
		if (!grid) return;
		grid = { ...grid, size: Math.round((grid.size + by) * 10) / 10 };
	};
</script>

<section class="gm" aria-label="GM controls">
	<h2>SCENES</h2>
	{#if scenes.length === 0}<p class="dim">No battle scenes yet. Make one from an uploaded map below.</p>{/if}
	<ul class="scenes">
		{#each scenes as s (s.id)}
			<li class:viewing={s.id === scene?.id}>
				<span class="name">{s.name}{#if s.active}<b class="live">ON THE TABLE</b>{/if}</span>
				<span class="actions">
					{#if s.id !== scene?.id}<button type="button" disabled={busy} onclick={() => onview(s.id)}>OPEN</button>{/if}
					{#if s.active}
						<button type="button" disabled={busy} onclick={() => onactivate(null)}>TAKE OFF</button>
					{:else}
						<button type="button" disabled={busy} onclick={() => onactivate(s.id)}>PUT ON TABLE</button>
					{/if}
					{#if confirmScene === s.id}
						<button type="button" class="danger" disabled={busy} onclick={() => { confirmScene = null; onremoveScene(s.id); }}>DELETE {s.name}?</button>
						<button type="button" onclick={() => (confirmScene = null)}>KEEP</button>
					{:else}
						<button type="button" disabled={busy} onclick={() => (confirmScene = s.id)}>DELETE</button>
					{/if}
				</span>
			</li>
		{/each}
	</ul>

	{#if maps.length === 0}
		<p class="dim">Upload a map on the <a href={campaignPath(campaign.id, 'map')}>MAP</a> page first. Battle scenes use the campaign's maps.</p>
	{:else}
		<form class="row" onsubmit={create}>
			<label>MAP
				<select bind:value={newMap} required>
					<option value="" disabled>Choose a map</option>
					{#each maps as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
				</select>
			</label>
			<label>SCENE NAME <input bind:value={newName} maxlength="80" required placeholder="Warehouse shootout" /></label>
			<button type="submit" disabled={busy || !newMap || !newName.trim()}>NEW SCENE</button>
		</form>
	{/if}

	{#if scene && grid}
		<h2>GRID</h2>
		<p class="dim small">Line the squares up with the map's own grid. The board shows your changes before you save.</p>
		<div class="grid-edit">
			<label>SQUARE (px) <input type="number" min="8" max="1024" step="0.5" bind:value={grid.size} /></label>
			<span class="nudges">
				<button type="button" aria-label="Smaller squares" onclick={() => resize(-0.5)}>−</button>
				<button type="button" aria-label="Bigger squares" onclick={() => resize(0.5)}>+</button>
			</span>
			<label>OFFSET X <input type="number" min="0" max="1023" step="0.5" bind:value={grid.x} /></label>
			<span class="nudges">
				<button type="button" aria-label="Move grid left" onclick={() => nudge('x', -1)}>←</button>
				<button type="button" aria-label="Move grid right" onclick={() => nudge('x', 1)}>→</button>
			</span>
			<label>OFFSET Y <input type="number" min="0" max="1023" step="0.5" bind:value={grid.y} /></label>
			<span class="nudges">
				<button type="button" aria-label="Move grid up" onclick={() => nudge('y', -1)}>↑</button>
				<button type="button" aria-label="Move grid down" onclick={() => nudge('y', 1)}>↓</button>
			</span>
		</div>
		{#if gridProblem}<p class="error" role="alert">{gridProblem}</p>{/if}
		<div class="row">
			<button type="button" disabled={busy || !gridChanged || !!gridProblem} onclick={() => grid && onsaveGrid(grid)}>SAVE GRID</button>
			{#if gridChanged}<button type="button" onclick={() => scene && (grid = { ...scene.grid })}>UNDO</button>{/if}
		</div>

		<h2>TOKENS <span class="dim small">{tokens.length} / {MAX_TOKENS}</span></h2>
		{#if missing.length}
			<button type="button" disabled={busy || tokens.length >= MAX_TOKENS} onclick={addParty}>
				ADD PARTY ({missing.map((p) => p.name).join(', ')})
			</button>
		{/if}
		<form class="row" onsubmit={addToken}>
			<label>LABEL <input bind:value={tokenLabel} maxlength={MAX_LABEL} required placeholder="Ganger 1" /></label>
			<label>RING
				<select bind:value={tokenColor}>{#each COLORS as c (c)}<option value={c}>{c.toUpperCase()}</option>{/each}</select>
			</label>
			<label>SIZE
				<select bind:value={tokenSize}>{#each [1, 2, 3, 4] as n (n)}<option value={n}>{n}×{n}</option>{/each}</select>
			</label>
			<label class="check"><input type="checkbox" bind:checked={tokenHidden} /> HIDDEN</label>
			<button type="submit" disabled={busy || !tokenLabel.trim() || tokens.length >= MAX_TOKENS}>ADD TOKEN</button>
		</form>

		{#if selected}
			<div class="selected" aria-label="Selected token">
				<h3>{selected.label}{#if selected.hidden}<span class="dim"> · hidden from players</span>{/if}</h3>
				<div class="row">
					<button type="button" disabled={busy} onclick={() => onupdate(selected, { hidden: !selected.hidden })}>
						{selected.hidden ? 'SHOW TO PLAYERS' : 'HIDE FROM PLAYERS'}
					</button>
					<label>SIZE
						<select value={selected.size} onchange={(e) => onupdate(selected, { size: Number(e.currentTarget.value) })}>
							{#each [1, 2, 3, 4] as n (n)}<option value={n}>{n}×{n}</option>{/each}
						</select>
					</label>
					<label>RING
						<select value={selected.color} onchange={(e) => onupdate(selected, { color: e.currentTarget.value as TokenColor })}>
							{#each COLORS as c (c)}<option value={c}>{c.toUpperCase()}</option>{/each}
						</select>
					</label>
					{#if confirmToken}
						<button type="button" class="danger" disabled={busy} onclick={() => { confirmToken = false; onremoveToken(selected); }}>REMOVE {selected.label}?</button>
						<button type="button" onclick={() => (confirmToken = false)}>KEEP</button>
					{:else}
						<button type="button" disabled={busy} onclick={() => (confirmToken = true)}>REMOVE</button>
					{/if}
				</div>
			</div>
		{:else}
			<p class="dim small">Tap a token to change or remove it.</p>
		{/if}
	{/if}
</section>

<style>
	.gm { display: grid; gap: 0.6rem; }
	h2 { margin: 0.6rem 0 0; font-family: var(--f-label); font-size: 0.75rem; color: var(--label); letter-spacing: 0.08em; }
	h3 { margin: 0; font-size: 0.9rem; }
	.scenes { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
	.scenes li { display: grid; gap: 0.3rem; padding: 0.4rem; border: 1px solid var(--frame-dim); }
	.scenes li.viewing { border-color: var(--red); }
	.name { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; color: var(--value); }
	.live { font-family: var(--f-label); font-size: 0.6rem; color: var(--ink-on-red); background: var(--red); padding: 0.1rem 0.35rem; font-weight: normal; }
	.actions, .row { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: end; }
	label { display: grid; gap: 0.2rem; font-family: var(--f-label); font-size: 0.6rem; color: var(--label); }
	label.check { display: flex; align-items: center; gap: 0.35rem; min-height: 44px; }
	input, select { min-height: 44px; }
	input[type='number'] { width: 7rem; }
	button { min-height: 44px; }
	.grid-edit { display: grid; grid-template-columns: auto auto; gap: 0.4rem 0.6rem; align-items: end; justify-content: start; }
	.nudges { display: flex; gap: 0.3rem; }
	.nudges button { min-width: 44px; }
	.selected { display: grid; gap: 0.4rem; padding: 0.5rem; border: 1px solid var(--red-dim); }
	.danger { color: var(--red-soft); border-color: var(--red); }
	.error { color: var(--red-soft); margin: 0; }
	.dim { color: var(--muted); }
	.small { font-size: 0.8rem; }
</style>
