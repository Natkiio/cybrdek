<script lang="ts">
	import { campaignPath } from '#lib/campaigns/paths.ts';
  import LiveTable from '#lib/components/net/LiveTable.svelte';
  import { campaign } from '#lib/campaigns/current.svelte.ts';
  import { gm } from '#lib/supabase/gm.svelte.ts';
</script>

<svelte:head><title>NET TABLE VIEW // CYBRDEK</title></svelte:head>
<div class="wide-page">
  <h1>NET TABLE VIEW</h1>
  <p><a href={campaignPath(campaign.id, 'net')}>ARCHITECTURES →</a></p>
  {#if !gm.ready}<p>CHECKING SESSION…</p>
  {:else if !gm.userId}<p><a href="/account">Sign in</a> as a campaign member to see the shared run.</p>
  {:else}{#key `${gm.userId}:${campaign.id}`}<LiveTable campaignId={campaign.id} isGm={gm.isGm} />{/key}{/if}
</div>
