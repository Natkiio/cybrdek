<script lang="ts">
	// The GM's fog of war controls (#179). With fog on, players see only the
	// revealed areas; the database withholds the tokens anywhere else.
	import { MAX_REVEALS, type Reveal } from '#lib/vtt/api.ts';

	let {
		fog,
		reveals,
		busy,
		revealing = $bindable(false),
		onfog,
		oncover,
		onrevealAll
	}: {
		fog: boolean;
		reveals: readonly Reveal[];
		busy: boolean;
		revealing?: boolean;
		onfog: (on: boolean) => void;
		/** Cover one area again, or every area with no id. */
		oncover: (revealId?: string) => void;
		onrevealAll: () => void;
	} = $props();

	let confirmCover = $state(false);
	const round = (n: number) => Math.round(n);
</script>

<section class="fog-panel" aria-label="Fog of war">
	<h2>FOG OF WAR</h2>
	<label class="check">
		<input type="checkbox" checked={fog} disabled={busy} onchange={(e) => onfog(e.currentTarget.checked)} />
		Hide the map from players except what you reveal
	</label>
	{#if fog}
		<p class="dim small">
			Players only receive tokens in revealed areas (and their own). The map picture is already shared on the MAP page,
			so the fog covers it on screen only.
		</p>
		<div class="row">
			<button type="button" aria-pressed={revealing} disabled={busy || reveals.length >= MAX_REVEALS}
				onclick={() => (revealing = !revealing)}>{revealing ? 'DONE REVEALING' : 'REVEAL AREAS'}</button>
			<button type="button" disabled={busy} onclick={onrevealAll}>REVEAL ALL</button>
			{#if reveals.length}
				{#if confirmCover}
					<button type="button" class="danger" disabled={busy} onclick={() => { confirmCover = false; oncover(); }}>COVER ALL {reveals.length}?</button>
					<button type="button" onclick={() => (confirmCover = false)}>KEEP</button>
				{:else}
					<button type="button" disabled={busy} onclick={() => (confirmCover = true)}>COVER ALL</button>
				{/if}
			{/if}
		</div>
		{#if reveals.length >= MAX_REVEALS}
			<p class="dim small" role="status">That's the most areas a scene can have ({MAX_REVEALS}). Cover some, or use REVEAL ALL, to reveal more.</p>
		{:else if revealing}<p class="dim small">Drag a rectangle on the board, or tap a square, to reveal it.</p>{/if}
		{#if reveals.length}
			<ul class="reveals" aria-label="Revealed areas">
				{#each reveals as r, i (r.id)}
					<li>
						<span>Area {i + 1} · {round(r.w)}×{round(r.h)} px at {round(r.x)}, {round(r.y)}</span>
						<button type="button" disabled={busy} aria-label="Cover area {i + 1} again" onclick={() => oncover(r.id)}>COVER</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="dim small">Nothing revealed yet: players see only their own tokens.</p>
		{/if}
	{/if}
</section>

<style>
	.fog-panel { display: grid; gap: 0.5rem; }
	h2 { margin: 0.6rem 0 0; font-family: var(--f-label); font-size: 0.75rem; color: var(--label); letter-spacing: 0.08em; }
	label.check { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; }
	.row { display: flex; flex-wrap: wrap; gap: 0.4rem; }
	button { min-height: 44px; }
	button[aria-pressed='true'] { border-color: var(--red); color: var(--bright); }
	.danger { border-color: var(--red); color: var(--red); }
	.reveals { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
	.reveals li { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; justify-content: space-between; border-top: 1px solid var(--frame-dim); padding-top: 0.3rem; }
	.reveals span { min-width: 0; overflow-wrap: anywhere; color: var(--value); font-size: 0.85rem; }
	.dim { color: var(--muted); margin: 0; }
	.small { font-size: 0.8rem; }
</style>
