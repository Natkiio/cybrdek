<script lang="ts">
	// The battle table (#177, part of #72): a map with a grid and live tokens.
	import BattleTable from '#lib/components/vtt/BattleTable.svelte';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
</script>

<svelte:head><title>BATTLE TABLE // CYBRDEK</title></svelte:head>

{#if !gm.session}
	<h1 class="sr-only">BATTLE</h1>
	<p class="note">Loading…</p>
{:else if !gm.userId}
	<h1 class="sr-only">BATTLE</h1>
	<p class="note">Sign in on the <a href="/account">ACCOUNT</a> page to join your campaign's battle table.</p>
{:else}
	<!-- Keyed: another account or campaign gets a fresh table, never the last one's tokens. -->
	{#key `${gm.userId}:${campaign.id}`}
		<BattleTable campaignId={campaign.id} userId={gm.userId} />
	{/key}
{/if}

<style>
	.note { padding: 1rem; color: var(--muted); }
</style>
