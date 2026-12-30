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
	import { lastOpened, openCampaign, openedCampaignId } from '#lib/campaigns/current.svelte.ts';
	import { forgetMembership, offlineRole, rememberMembership } from '#lib/campaigns/offline-access.ts';
	import { CAMPAIGN_ID } from '#lib/campaigns/paths.ts';
	import { startCampaignRolls } from '#lib/rolls/campaign.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let { children }: { children: Snippet } = $props();

	// Fixed for this layout's life: a different id is a new page load.
	const id = untrack(() => page.params.id ?? '');
	const elsewhere = openedCampaignId() !== null && openedCampaignId() !== id;
	if (elsewhere) location.assign(untrack(() => page.url.href));

	type View = { state: 'checking' } | { state: 'signed-out' } | CampaignAccess | { state: 'offline'; name: string; role: 'gm' | 'player' };

	// Pages that already keep an on-device copy (lore, maps) can open offline for
	// an account whose membership was verified here before. Nothing else does,
	// and writes still need the server.
	const OFFLINE_PAGES = /^\/campaigns\/\[id=campaign\]\/(lore|map)(\/|$)/;
	let view = $state<View>({ state: 'checking' });
	let attempt = $state(0);

	$effect(() => {
		const userId = gm.userId;
		void attempt;
		if (elsewhere || !gm.session) return;
		if (!CAMPAIGN_ID.test(id)) return void (view = { state: 'denied' });
		if (!userId) return void (view = { state: 'signed-out' });
		// Once open, a change of account is handled by the account-change reload.
		if (['open', 'offline'].includes(untrack(() => view.state))) return;
		view = { state: 'checking' };
		// Only a confirmed login gets a true answer (#228). With no connection,
		// go straight to what this device may open.
		const offline = gm.login === 'unreachable' || (gm.login === 'checking' && navigator.onLine === false);
		if (gm.login === 'checking' && !offline) return;
		let live = true;
		const answer: Promise<CampaignAccess> = offline ? Promise.resolve({ state: 'unavailable' }) : checkAccess(id, userId);
		void answer.then((result) => {
			if (!live || gm.userId !== userId) return; // a stale reply
			if (result.state === 'open') {
				rememberMembership(userId, id, result.role);
				openCampaign({ id, name: result.name });
				gm.isGm = result.role === 'gm';
				view = result;
			} else if (result.state === 'denied') {
				forgetMembership(userId, id);
				view = result;
			} else {
				// Couldn't check. Never treated as denied; an earlier verified
				// membership opens only the pages with an offline copy.
				const role = offlineRole(userId, id);
				if (role && OFFLINE_PAGES.test(page.route.id ?? '')) {
					const name = lastOpened()?.id === id ? lastOpened()!.name : 'Campaign';
					openCampaign({ id, name });
					gm.isGm = role === 'gm';
					view = { state: 'offline', name, role };
				} else view = result;
			}
		});
		return () => (live = false);
	});

	// The campaign's shared roll log runs only while access is open (not offline).
	$effect(() => {
		if (view.state !== 'open') return;
		const userId = gm.userId;
		// Only an account change restarts the session, not its own log updates.
		return untrack(() => startCampaignRolls(id, userId));
	});

	// Leaving the campaign: its GM role no longer applies.
	$effect(() => () => {
		gm.isGm = false;
	});
</script>

{#if view.state === 'open' || view.state === 'offline'}
	<CampaignBar {id} name={view.name} role={view.role} />
	{#if view.state === 'open'}
		{@render children()}
	{:else if OFFLINE_PAGES.test(page.route.id ?? '')}
		<p class="offline" role="status">OFFLINE: showing what this device saved. Changes need a connection.</p>
		{@render children()}
	{:else}
		<Panel title="OFFLINE">
			<p>This page needs a connection. Lore and maps you've opened before still work offline.</p>
			<p><button type="button" onclick={() => location.reload()}>TRY AGAIN</button></p>
		</Panel>
	{/if}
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

<style>
	.offline {
		margin: 0 0 1rem;
		color: var(--muted);
		font-size: 0.8rem;
	}
</style>
