<script lang="ts">
	import HomebrewNotice from '#lib/components/HomebrewNotice.svelte';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onMount, untrack } from 'svelte';
	import NavDrawer from '#lib/components/nav/NavDrawer.svelte';
	import NavLinks from '#lib/components/nav/NavLinks.svelte';
	import NavMenu from '#lib/components/nav/NavMenu.svelte';
	import { CAMPAIGNS_HOME, CHARACTER_LINKS, DICE_LINK, RULES_LINKS, currentLink, type NavLink } from '#lib/components/nav/links.ts';
	import { listCampaigns } from '#lib/campaigns/api.ts';
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { beforeNavigate } from '$app/navigation';
	import IncomingTransmission from '#lib/components/messages/IncomingTransmission.svelte';
	import { startCampaignRolls } from '#lib/rolls/campaign.svelte.ts';
	import { page } from '$app/state';
	import { campaign, openedCampaignId } from '#lib/campaigns/current.svelte.ts';
	import { gm, signOut, startGmSession } from '#lib/supabase/gm.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// The top bar (#214): the same for everyone. CAMPAIGNS lists the campaigns
	// you're in (never public ones you haven't joined); each campaign's places
	// are tabs in its own bar, under /campaigns/<id>.
	let myCampaigns = $state.raw<NavLink[]>([]);
	$effect(() => {
		const userId = gm.userId;
		myCampaigns = [];
		if (!userId) return;
		let live = true;
		void listCampaigns(userId).then((list) => {
			if (!live || gm.userId !== userId) return;
			myCampaigns = list
				.filter((c) => c.role !== null)
				.map((c) => ({ href: campaignPath(c.id), label: c.name, badge: c.role === 'gm' ? 'GM' : undefined }));
		});
		return () => (live = false);
	});

	// A page load opens one campaign: arriving at another (a link, Back, Forward
	// or code) is a full load, so nothing from the last one survives (#214).
	beforeNavigate(({ to, cancel }) => {
		const next = to?.route.id?.startsWith('/campaigns/[id=campaign]') ? to.params?.id : undefined;
		const opened = openedCampaignId();
		if (!to || !next || !opened || next === opened) return;
		cancel();
		location.assign(to.url.href);
	});

	const path = $derived(page.url.pathname);
	const inCharacters = $derived(currentLink(path, CHARACTER_LINKS));
	const inCampaign = $derived(currentLink(path, [CAMPAIGNS_HOME, ...myCampaigns]));
	const inOpenCampaign = $derived(!!page.route.id?.startsWith('/campaigns/[id=campaign]') && openedCampaignId() === page.params.id);
	const inRules = $derived(currentLink(path, RULES_LINKS));
	const inDice = $derived(currentLink(path, [DICE_LINK]));
	const atAccount = $derived(path === '/account' || path.startsWith('/account/'));
	// Phones show where you are beside the logo.
	const here = $derived(
		inOpenCampaign ? campaign.name : ((inCharacters ?? inCampaign ?? inRules ?? inDice)?.label ?? (atAccount ? 'ACCOUNT' : ''))
	);
	const initials = $derived((gm.email ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'ME');

	let drawerOpen = $state(false);
	let menuButton = $state<HTMLButtonElement>();
	let brand = $state<HTMLAnchorElement>();

	onMount(startGmSession);

	$effect(() => {
		const id = campaign.id;
		const userId = gm.userId;
		// Only account/campaign changes restart the session, not its own log updates.
		return untrack(() => startCampaignRolls(id, userId));
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>CYBRDEK</title>
</svelte:head>

<IncomingTransmission />

{#snippet characterLinks()}<NavLinks heading="Your characters" links={CHARACTER_LINKS} current={inCharacters} />{/snippet}
{#snippet campaignPlaces()}
	<NavLinks heading="Campaigns" links={[...myCampaigns, CAMPAIGNS_HOME]} current={inCampaign} />
{/snippet}
{#snippet rulesLinks()}<NavLinks heading="Reference" links={RULES_LINKS} current={inRules} />{/snippet}

<!-- One bar for everyone (#214). Laptops: CHARACTERS, CAMPAIGNS and RULES menus,
     DICE and the account menu. Phones: where you are, and ☰ opens the drawer. -->
<header class="bar">
	<div class="bar-row">
		<a href="/" class="brand" bind:this={brand}>CYBRDEK://</a>
		<span class="here" aria-hidden="true">{here}</span>
		<nav class="inline" aria-label="Main">
			<NavMenu label="CHARACTERS" current={!!inCharacters}>{@render characterLinks()}</NavMenu>
			<NavMenu label="CAMPAIGNS" current={!!inCampaign}>{@render campaignPlaces()}</NavMenu>
			<NavMenu label="RULES" current={!!inRules}>{@render rulesLinks()}</NavMenu>
			<a href={DICE_LINK.href} class="dice" aria-current={inDice ? 'page' : undefined}>{DICE_LINK.label}</a>
		</nav>
		<div class="right">
			{#if gm.email}
				<span class="wide-only">
					<NavMenu label={initials} name="Account menu" align="right" variant="avatar" current={atAccount}>
						<p class="who">{gm.email}</p>
						<a class="item" href="/account" aria-current={atAccount ? 'page' : undefined}>ACCOUNT SETTINGS</a>
						<button type="button" class="item" onclick={signOut}>SIGN OUT</button>
					</NavMenu>
				</span>
			{:else}
				<a href="/account" class="sign-in" aria-current={atAccount ? 'page' : undefined}>SIGN IN</a>
				<a href="/account?new" class="create wide-only">CREATE ACCOUNT</a>
			{/if}
			<button
				type="button"
				class="menu-button"
				bind:this={menuButton}
				aria-label="Menu"
				aria-expanded={drawerOpen}
				aria-controls="site-menu"
				onclick={() => (drawerOpen = true)}
			>
				<svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true"><path d="M0 1h18M0 7h18M0 13h18" /></svg>
			</button>
		</div>
	</div>
</header>

<NavDrawer bind:open={drawerOpen} opener={menuButton} fallback={brand}>
	<section>{@render characterLinks()}</section>
	<section>{@render campaignPlaces()}</section>
	<section>
		<NavLinks heading="Tools" links={[...RULES_LINKS, DICE_LINK]} current={inRules ?? inDice} />
	</section>
	<section class="drawer-account">
		{#if gm.email}
			<p class="who">{gm.email}</p>
			<a class="item" href="/account" aria-current={atAccount ? 'page' : undefined}>ACCOUNT SETTINGS</a>
			<button type="button" class="item" onclick={signOut}>SIGN OUT</button>
		{:else}
			<a class="item" href="/account" aria-current={atAccount ? 'page' : undefined}>SIGN IN</a>
			<a class="item" href="/account?new">CREATE ACCOUNT</a>
		{/if}
	</section>
</NavDrawer>

<div class="shell">
	<main>
		{@render children()}
	</main>

	<!-- R. Talsorian's Homebrew Content Policy notice: on every page. -->
	<footer><HomebrewNotice /></footer>
</div>

<style>
	.shell {
		max-width: 960px;
		margin: 0 auto;
		padding: 1.25rem 1rem 1rem;
	}

	/* Pages built to fill a laptop screen (the sheet, the GM's combat console)
	   opt out of the reading width. */
	.shell:has(:global(.sheet), :global(.wide-page)) {
		max-width: 1800px;
		padding-inline: clamp(1rem, 3vw, 4.5rem);
	}

	footer {
		margin-top: 2rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--frame-dim);
		color: var(--muted);
		font-size: 0.75rem;
		line-height: 1.5;
	}

	/* The moon pages (signed-out splash, login) fill the screen and carry the
	   notice themselves (#206). Home's brief "signed in or not?" placeholder hides it too (#204). */
	.shell:has(:global(.moon-stage, .splash-wait)) > footer {
		display: none;
	}

	footer :global(a) {
		color: var(--label);
		text-decoration: underline;
	}

	/* ---- the bar */
	.bar {
		container: bar / inline-size;
		position: sticky;
		top: 0;
		z-index: 50;
		background: var(--bg-1);
		border-bottom: 1px solid var(--frame-dim);
	}

	.bar-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 3.5rem;
		padding: 0.35rem 0.75rem 0.35rem 1rem;
		font-family: var(--f-mono);
		letter-spacing: 0.08em;
	}

	.bar a {
		border-bottom: none;
	}

	.brand {
		flex: none;
		font-family: var(--f-label);
		font-size: 0.66rem;
		letter-spacing: 0.06em;
		color: var(--red);
		text-shadow: 0 0 12px var(--red-glow);
	}

	.here {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.75rem;
		color: var(--muted);
		letter-spacing: 0.1em;
	}

	.inline,
	.wide-only {
		display: none;
	}

	.right {
		flex: none;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}

	.sign-in,
	.create {
		min-height: 44px;
		align-items: center;
		padding: 0 0.7rem;
		border: 1px solid var(--frame-dim);
		color: var(--value);
		font-size: 0.75rem;
		white-space: nowrap;
	}

	.sign-in {
		display: inline-flex;
	}

	.create {
		align-items: center;
		background: var(--red);
		border-color: var(--red);
		color: var(--ink-on-red);
	}

	.sign-in:hover,
	.sign-in:focus-visible,
	.sign-in[aria-current='page'] {
		border-color: var(--red);
		color: var(--red);
	}

	.menu-button {
		width: 44px;
		height: 44px;
		padding: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: transparent;
	}

	.menu-button path {
		stroke: var(--value);
		stroke-width: 2;
		fill: none;
	}

	/* Very narrow, or very large text: SIGN IN waits in the ☰ menu. The rem here
	   follows the text size, unlike a media query's. */
	@container bar (max-width: 17rem) {
		.sign-in {
			display: none;
		}
	}

	/* ---- account items, in the avatar menu and the drawer */
	.who {
		margin: 0.5rem 0.6rem 0.25rem;
		color: var(--muted);
		font-size: 0.8rem;
		overflow-wrap: anywhere;
	}

	.item {
		display: flex;
		align-items: center;
		width: 100%;
		min-height: 44px;
		padding: 0 0.6rem;
		border: 1px solid transparent;
		background: none;
		color: var(--value);
		font-family: var(--f-mono);
		font-size: 1rem;
		letter-spacing: 0.08em;
		text-align: left;
	}

	.item:hover,
	.item:focus-visible {
		border-color: var(--frame-dim);
		background: var(--bg-2);
	}

	.item[aria-current='page'] {
		color: var(--red);
	}

	.drawer-account {
		border-top: 1px solid var(--frame-dim);
		padding-top: 0.25rem;
	}

	/* ---- laptops: menus inline, no drawer */
	@media (min-width: 900px) {
		.bar-row {
			gap: 1.6rem;
			padding: 0.35rem clamp(1rem, 3vw, 4.5rem);
		}

		.here,
		.menu-button {
			display: none;
		}

		.inline {
			display: flex;
			align-items: center;
			gap: 1.4rem;
		}

		.wide-only {
			display: inline-flex;
		}

		.dice {
			min-height: 44px;
			display: inline-flex;
			align-items: center;
			padding: 0.4rem 0 0.25rem;
			border-bottom: 2px solid transparent !important;
			color: var(--label);
			font-size: 0.8rem;
			letter-spacing: 0.1em;
		}

		.dice:hover,
		.dice:focus-visible {
			color: var(--value);
		}

		.dice[aria-current='page'] {
			color: var(--red);
			border-bottom-color: var(--red) !important;
		}
	}
</style>
