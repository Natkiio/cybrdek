<script lang="ts">
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import Architectures from '#lib/components/net/Architectures.svelte';
	import LiveTable from '#lib/components/net/LiveTable.svelte';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
</script>

<svelte:head><title>NET ARCHITECTURES // CYBRDEK</title></svelte:head>
<h1>NET ARCHITECTURES</h1>
<p><a href={campaignPath(campaign.id, 'net/table')}>TABLE VIEW →</a></p>
{#if !gm.ready}<p>CHECKING SESSION…</p>
{:else if !gm.userId}<p>
		<a href="/account">Sign in</a> as a campaign member to see revealed floors, or as its GM to build
		an Architecture.
	</p>
{:else}{#key `${gm.userId}:${campaign.id}`}
	{#if gm.isGm}<LiveTable campaignId={campaign.id} isGm summaryOnly />{/if}
	<Architectures campaignId={campaign.id} />
{/key}{/if}
