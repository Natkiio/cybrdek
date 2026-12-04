<script lang="ts">
	import { PROGRAMS } from '#lib/rulesets/red/programs.ts';
	import Panel from '#lib/components/Panel.svelte';
	import type { PlayerEncounter } from '#lib/combat/api.ts';
	import { WOUND_LABELS } from '#lib/rulesets/red/wounds.ts';
	let { encounter }: { encounter: PlayerEncounter } = $props();
</script>

<!-- One read-only status line, then who's up (in words, not just red), then the
     queue with your own character standing out (#101). -->
<Panel title="THE FIGHT · READ ONLY">
	{#if encounter.combatants.length === 0}
		<p class="dim">The GM hasn't added anyone yet.</p>
	{:else}
		{#if encounter.started}
			{@const up = encounter.combatants.find((c) => c.id === encounter.currentId)}
			<p class="status"><span class="round">ROUND {encounter.round}</span> Up now: <strong>{up?.name ?? '—'}</strong>{#if up?.hp !== undefined}{' · '}<span class="you-up">YOUR TURN</span>{/if}</p>
		{:else}
			<p class="dim status">Waiting for the GM to start the fight.</p>
		{/if}
		<ol aria-label="Initiative queue">
			{#each encounter.combatants as c (c.id)}
				<li class:current={c.id === encounter.currentId} class:mine={c.hp !== undefined}>
					<div class="who">
						{#if c.id === encounter.currentId}<span class="turn">▶ TURN</span>{/if}
						<strong>{c.name}</strong> <span class="dim">{c.side === 'pc' ? 'PC' : 'NPC'}</span>
					</div>
					<div class="state">{c.wound === 'dead' ? 'Dead' : c.wound === 'derezzed' ? 'Derezzed' : c.netKind === 'ice' || c.netKind === 'demon' ? (c.wound === 'unhurt' ? 'Rezzed' : 'Damaged') : WOUND_LABELS[c.wound]}</div>
					{#if c.hp !== undefined && c.sp}
						<div class="own">YOUR CHARACTER · HP {c.hp}/{c.maxHp} · SP {c.sp.head}/{c.sp.body}</div>
						<div class="hpbar" aria-hidden="true"><span style:width="{Math.max(0, Math.min(100, (c.hp / (c.maxHp || 1)) * 100))}%"></span></div>
					{/if}
					{#if c.netStatus}
						<div class="own net">YOUR NET SNAPSHOT · {c.netStatus.jackedIn ? 'JACKED IN' : 'JACKED OUT'}{c.netStatus.fire ? ' · ON FIRE' : ''}{c.netStatus.glue ? ' · MOVEMENT / SAFE EXIT BLOCKED' : ''}</div>
						<ul class="programs">{#each c.netStatus.programs as p (p.id)}<li>{PROGRAMS.find(d => d.id === p.defId)?.name ?? p.defId} · {p.rez} REZ · {p.phase}</li>{/each}</ul>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</Panel>

<style>
	.status { margin: 0 0 0.75rem; }
	.round { font-family: var(--f-label); font-size: 0.55rem; letter-spacing: 0.14em; color: var(--muted); margin-right: 0.5rem; }
	.status strong { color: var(--red); font-weight: normal; }
	.you-up { color: var(--bright); font-family: var(--f-label); font-size: 0.6rem; letter-spacing: 0.12em; }
	ol { margin: 0; padding-left: 1.6rem; display: grid; gap: 0.65rem; }
	ol > li { padding: 0.6rem; border: 1px solid var(--frame-dim); overflow-wrap: anywhere; }
	ol > li.current { border-color: var(--red); border-left-width: 4px; }
	/* Your own character: brighter frame and its vitals larger. */
	ol > li.mine { border-color: var(--bright-dim); background: var(--bg-1); }
	ol > li.mine.current { border-color: var(--red); }
	strong { color: var(--value); }
	.dim { color: var(--muted); }
	.turn { color: var(--red); font-family: var(--f-label); font-size: 0.55rem; letter-spacing: 0.14em; margin-right: 0.5rem; }
	.state { color: var(--label); font-size: 0.85rem; }
	.own { color: var(--bright); margin-top: 0.4rem; font-size: 1.05rem; }
	.own.net { font-size: 0.85rem; }
	.hpbar { height: 4px; background: var(--bg-3); margin-top: 0.3rem; }
	.hpbar span { display: block; height: 100%; background: var(--bright); }
	.programs { margin: 0.3rem 0 0; padding-left: 1rem; color: var(--label); font-size: 0.85rem; }
</style>
