<script lang="ts">
	import type { Architecture, NetConnection } from '#lib/net/architecture.ts';
	import { staircaseRows } from '#lib/net/staircase.ts';
	let { draft = $bindable() }: { draft: Architecture } = $props();
	let from = $state('');
	let to = $state('');
	const connections = $derived(draft.connections ?? []);
	const rows = $derived(staircaseRows(draft.floors, connections));
	const width = $derived(Math.max(300, ...rows.map(row => row.length * 140)));
	const spots = $derived(rows.flatMap((row, depth) => row.map((floor, column) => ({
		id: floor.id, label: floor.label,
		x: width * (column + 0.5) / row.length, y: 38 + depth * 75
	}))));
	function spot(id: string) { return spots.find((item) => item.id === id); }
	function connect() {
		if (!from || !to || from === to || connections.some((edge) => edge.from === from && edge.to === to)) return;
		draft.connections = [...connections, { from, to }];
		to = '';
	}
	function disconnect(edge: NetConnection) {
		draft.connections = connections.filter((item) => item !== edge);
	}
</script>

<section class="graph" aria-label="Branch graph editor">
	<h3>BRANCHES</h3>
	<p>Connect floors from the entrance. A floor may have two exits; paths may meet again. Branches at the same depth share a row.</p>
	<label>Entrance floor
		<select value={draft.entranceId ?? ''} onchange={(e) => draft.entranceId = e.currentTarget.value || null}>
			<option value="">Choose entrance</option>
			{#each draft.floors as floor (floor.id)}<option value={floor.id}>{floor.label}</option>{/each}
		</select>
	</label>
	{#if draft.floors.length > 1}
		<div class="connect">
			<label>From floor<select bind:value={from}><option value="">Choose floor</option>{#each draft.floors as floor (floor.id)}<option value={floor.id}>{floor.label}</option>{/each}</select></label>
			<label>To floor<select bind:value={to}><option value="">Choose floor</option>{#each draft.floors as floor (floor.id)}<option value={floor.id}>{floor.label}</option>{/each}</select></label>
			<button type="button" disabled={!from || !to || from === to || connections.some((edge) => edge.from === from && edge.to === to)} onclick={connect}>CONNECT FLOORS</button>
		</div>
	{/if}
	{#if connections.length}
		<ul aria-label="Connections">
			{#each connections as edge (`${edge.from}:${edge.to}`)}
				<li><span>{spot(edge.from)?.label ?? 'Missing floor'} → {spot(edge.to)?.label ?? 'Missing floor'}</span><button type="button" aria-label={`REMOVE CONNECTION: ${spot(edge.from)?.label} to ${spot(edge.to)?.label}`} onclick={() => disconnect(edge)}>REMOVE</button></li>
			{/each}
		</ul>
	{/if}
	{#if spots.length}
		<div class="preview" role="img" aria-label={`Graph preview: ${spots.map((s) => s.label).join(', ')}`}>
			<svg style:min-width={`${width}px`} viewBox={`0 0 ${width} ${Math.max(75, rows.length * 75)}`} aria-hidden="true">
				{#each connections as edge (`${edge.from}:${edge.to}`)}
					{@const a = spot(edge.from)}{@const b = spot(edge.to)}
					{#if a && b}<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />{/if}
				{/each}
				{#each spots as node (node.id)}
					<circle cx={node.x} cy={node.y} r="14" class:entrance={node.id === draft.entranceId} />
					<text x={node.x} y={node.y + 27} text-anchor="middle">{node.label.slice(0, 22)}</text>
				{/each}
			</svg>
		</div>
	{/if}
</section>

<style>
	.graph { border: 1px solid var(--frame-dim); padding: 0.75rem; margin: 0.75rem 0; min-width: 0; }
	h3 { color: var(--label); margin: 0 0 0.5rem; }
	p { color: var(--muted); }
	label { display: grid; gap: 0.3rem; min-width: 0; }
	.connect { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem; margin: 0.75rem 0; }
	.connect label { flex: 1 1 10rem; }
	select, button { min-height: 44px; max-width: 100%; }
	select { width: 100%; min-width: 0; }
	ul { list-style: none; padding: 0; }
	li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.4rem; border-top: 1px solid var(--frame-dim); padding: 0.35rem 0; }
	li span { min-width: 0; overflow-wrap: anywhere; }
	.preview { overflow: auto; max-height: 30rem; border: 1px dashed var(--frame-dim); }
	svg { display: block; width: min(100%, 30rem); min-width: 18rem; height: auto; }
	line { stroke: var(--red); stroke-width: 2; }
	circle { fill: var(--bg-1); stroke: var(--label); stroke-width: 2; }
	circle.entrance { fill: var(--red); }
	text { fill: var(--value); font-size: 10px; }
</style>
