<script lang="ts">
	// One item in the party stash (#76): what it is at a glance, TAKE, and the
	// GM's REMOVE behind a confirm so it isn't hit by accident.
	import type { StashItem } from '#lib/campaigns/stash.ts';

	let {
		entry,
		canTake,
		canRemove,
		busy,
		ontake,
		onremove
	}: {
		entry: StashItem;
		canTake: boolean;
		canRemove: boolean;
		busy: boolean;
		ontake: () => void;
		onremove: () => void;
	} = $props();

	let confirming = $state(false);

	// Someone else put it there, so read every field defensively.
	const summary = $derived.by(() => {
		const item = (typeof entry.item === 'object' && entry.item !== null ? entry.item : {}) as Record<string, unknown>;
		if (item.kind === 'weapon' && typeof item.damage === 'string') return `WEAPON · ${item.damage}`;
		if (item.kind === 'armor' && typeof item.sp === 'number') return `ARMOR · SP ${item.sp}`;
		return typeof item.quantity === 'number' && item.quantity > 1 ? `×${item.quantity}` : 'ITEM';
	});
</script>

<li>
	<div class="what">
		<span class="name">{entry.name}</span>
		<span class="kind">{summary}</span>
	</div>
	<div class="actions">
		{#if confirming}
			<button type="button" class="danger" disabled={busy} onclick={() => { confirming = false; onremove(); }}>YES, REMOVE</button>
			<button type="button" disabled={busy} onclick={() => (confirming = false)}>KEEP</button>
		{:else}
			{#if canTake}<button type="button" disabled={busy} onclick={ontake} aria-label="Take {entry.name}">TAKE</button>{/if}
			{#if canRemove}<button type="button" disabled={busy} onclick={() => (confirming = true)} aria-label="Remove {entry.name}">REMOVE</button>{/if}
		{/if}
	</div>
</li>

<style>
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--frame-dim);
	}
	.what { display: grid; min-width: 0; }
	.name { color: var(--bright); overflow-wrap: anywhere; }
	.kind { color: var(--muted); font-size: 0.75rem; letter-spacing: 0.08em; }
	.actions { display: flex; gap: 0.5rem; }
	button { min-height: 44px; }
	.danger { border-color: var(--red); color: var(--red-soft); }
</style>
