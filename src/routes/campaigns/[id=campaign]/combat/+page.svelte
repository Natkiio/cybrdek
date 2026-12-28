<script lang="ts">
	// Fights belong to a campaign (#214): the campaign layout has already checked
	// you're signed in and a member, so there's no device-only tracker any more.
	import CampaignCombat from '#lib/components/combat/CampaignCombat.svelte';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
</script>

<svelte:head><title>COMBAT // CYBRDEK</title></svelte:head>
{#if gm.userId}
	{#key `${gm.userId}:${campaign.id}`}<CampaignCombat userId={gm.userId} campaignId={campaign.id} />{/key}
{/if}
