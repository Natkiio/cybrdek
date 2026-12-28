<script lang="ts">
	// The open campaign's own bar (#214): its name, your role, and its places as
	// tabs. GM-only places show only to this campaign's GM. On a phone the tabs
	// scroll sideways and the current one is scrolled into view.
	import { page } from '$app/state';
	import type { CampaignRole } from '#lib/campaigns/api.ts';
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { CAMPAIGN_PLACES, currentLink } from './links.ts';

	let { id, name, role }: { id: string; name: string; role: CampaignRole } = $props();

	const tabs = $derived(
		CAMPAIGN_PLACES.filter((p) => !p.gmOnly || role === 'gm').map((p) => ({ ...p, href: campaignPath(id, p.place) }))
	);
	const current = $derived(currentLink(page.url.pathname, tabs));

	let strip = $state<HTMLElement>();
	$effect(() => {
		void current;
		strip?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
</script>

<nav class="campaign-bar" aria-label={name}>
	<div class="head">
		<strong>{name}</strong>
		<span class="badge" class:gm={role === 'gm'}>{role === 'gm' ? 'GM' : 'PLAYER'}</span>
	</div>
	<ul class="tabs" bind:this={strip}>
		{#each tabs as tab (tab.href)}
			<li>
				<a href={tab.href} class:gm-only={tab.gmOnly} aria-current={tab === current ? 'page' : undefined}>
					{#if tab.gmOnly}<span aria-hidden="true">◆ </span>{/if}{tab.label}
				</a>
			</li>
		{/each}
	</ul>
</nav>

<style>
	.campaign-bar {
		margin: -0.5rem 0 1.25rem;
		border-bottom: 1px solid var(--frame-dim);
	}

	.head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
	}

	strong {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--f-label);
		font-size: 0.85rem;
		font-weight: 400;
		letter-spacing: 0.04em;
		color: var(--bright);
	}

	.badge {
		flex: none;
		padding: 0.15rem 0.4rem;
		border: 1px solid var(--frame-dim);
		font-family: var(--f-label);
		font-size: 0.55rem;
		letter-spacing: 0.12em;
		color: var(--label);
	}

	.badge.gm {
		border-color: var(--red);
		color: var(--red);
	}

	.tabs {
		display: flex;
		gap: 0.15rem;
		margin: 0.25rem 0 0;
		padding: 0;
		list-style: none;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.tabs li {
		flex: none;
	}

	a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.6rem;
		border-bottom: 2px solid transparent;
		color: var(--label);
		font-family: var(--f-mono);
		font-size: 0.8rem;
		letter-spacing: 0.1em;
		white-space: nowrap;
	}

	a:hover,
	a:focus-visible {
		color: var(--value);
	}

	a[aria-current='page'] {
		color: var(--red);
		border-bottom-color: var(--red);
	}

	.gm-only {
		color: var(--red-soft);
	}
</style>
