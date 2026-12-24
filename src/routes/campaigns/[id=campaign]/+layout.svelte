<script lang="ts">
	// Every campaign page (#214). The address is the authority: this layout
	// checks this account's membership of /campaigns/<id> first, and only then
	// opens the campaign and renders its pages, so nothing loads before access
	// is known. A page load opens one campaign; arriving at another is a full
	// reload (see the root layout), so no state from the last one survives.
	import { page } from '$app/state';
	import { untrack, type Snippet } from 'svelte';
	import Panel from '#lib/components/Panel.svelte';
	import CampaignBar from '#lib/components/nav/CampaignBar.svelte';
	import { checkAccess, type CampaignAccess } from '#lib/campaigns/access.ts';
	import { openCampaign, openedCampaignId } from '#lib/campaigns/current.svelte.ts';
	import { CAMPAIGN_ID } from '#lib/campaigns/paths.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let { children }: { children: Snippet } = $props();

	// Fixed for this layout's life: a different id is a new page load.
	const id = untrack(() => page.params.id ?? '');
	const elsewhere = openedCampaignId() !== null && openedCampaignId() !== id;
	if (elsewhere) location.assign(untrack(() => page.url.href));

	type View = { state: 'checking' } | { state: 'signed-out' } | CampaignAccess;
	let view = $state<View>({ state: 'checking' });
	let attempt = $state(0);

	$effect(() => {
		const userId = gm.userId;
		void attempt;
		if (elsewhere || !gm.session) return;
		if (!CAMPAIGN_ID.test(id)) return void (view = { state: 'denied' });
		if (!userId) return void (view = { state: 'signed-out' });
		// Once open, a change of account is handled by the account-change reload.
		if (untrack(() => view.state) === 'open') return;
		view = { state: 'checking' };
		let live = true;
		void checkAccess(id, userId).then((result) => {
			if (!live || gm.userId !== userId) return; // a stale reply
			if (result.state === 'open') {
				openCampaign({ id, name: result.name });
				gm.isGm = result.role === 'gm';
			}
			view = result;
		});
		return () => (live = false);
	});
</script>

{#if view.state === 'open'}
	<CampaignBar {id} name={view.name} role={view.role} />
	{@render children()}
{:else if view.state === 'checking'}
	<p class="dim" role="status">Opening campaign…</p>
{:else}
	<h1>CAMPAIGN</h1>
	<Panel title={view.state === 'signed-out' ? 'SIGN IN FIRST' : view.state === 'denied' ? 'NOT FOUND' : "CAN'T CHECK"}>
		{#if view.state === 'signed-out'}
			<p>Sign in to open this campaign. Only its members can see it.</p>
			<p><a class="action-link" href="/account">SIGN IN →</a></p>
		{:else if view.state === 'denied'}
			<p>Campaign not found, or you're not in it. Ask its GM for an invite link.</p>
			<p><a class="action-link" href="/campaigns">YOUR CAMPAIGNS →</a></p>
		{:else}
			<p>Couldn't reach Cybrdek to check this campaign. Check your connection and try again.</p>
			<p><button type="button" onclick={() => attempt++}>TRY AGAIN</button></p>
		{/if}
	</Panel>
{/if}
