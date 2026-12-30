<script lang="ts">
	// Your campaigns (#214): the ones you're in, and starting a new one. Each
	// campaign opens at its own address, /campaigns/<id>; joining is by invite link.
	import Panel from '#lib/components/Panel.svelte';
	import { createCampaign, listCampaigns, type CampaignListing } from '#lib/campaigns/api.ts';
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { latestOnly } from '#lib/lore/latest.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let campaigns = $state.raw<CampaignListing[]>([]);
	let loaded = $state(false);
	let name = $state('');
	let error = $state('');
	let busy = $state(false);

	const latest = latestOnly();
	let listedFor: string | null | undefined; // whose campaigns the list shows

	$effect(() => {
		const userId = gm.userId;
		if (!gm.session) return;
		const current = latest.begin(); // an answer still on its way no longer counts
		if (userId !== listedFor) {
			// Someone else: never leave the last account's campaigns up while waiting.
			listedFor = userId;
			campaigns = [];
			loaded = !userId;
		}
		if (!userId || gm.login !== 'confirmed') return;
		void listCampaigns(userId).then((list) => {
			if (!current()) return;
			campaigns = list.filter((c) => c.role !== null); // never public campaigns you haven't joined
			loaded = true;
		});
	});

	async function create(event: SubmitEvent) {
		event.preventDefault();
		if (!name.trim() || gm.login !== 'confirmed') return;
		busy = true;
		const result = await createCampaign(name);
		busy = false;
		if ('error' in result) error = result.error;
		else location.assign(campaignPath(result.id)); // a full load: it's a new campaign
	}
</script>

<svelte:head><title>CAMPAIGNS // CYBRDEK</title></svelte:head>

<h1>CAMPAIGNS</h1>

<div class="hq">
	<div class="col">
		<Panel title="YOUR CAMPAIGNS">
			{#if !gm.session || (gm.userId && !loaded)}
				<p class="dim">{gm.login === 'unreachable' ? "Can't reach the server. Your campaigns will show once you're back online." : 'LOADING…'}</p>
			{:else if !gm.userId}
				<p class="dim"><a href="/account">Sign in</a> to see your campaigns. To join one, open its GM's invite link.</p>
			{:else if campaigns.length === 0}
				<p class="dim">You're not in any campaigns yet. Start one, or open a GM's invite link to join theirs.</p>
			{:else}
				<ul>
					{#each campaigns as c (c.id)}
						<li>
							<a class="campaign" href={campaignPath(c.id)}>
								<span class="name">{c.name}</span>
								<span class="badge" class:gm={c.role === 'gm'}>{c.role === 'gm' ? 'GM' : 'PLAYER'}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</Panel>
	</div>

	<div class="col">
		<Panel title="START A CAMPAIGN">
			{#if gm.email}
				<form onsubmit={create}>
					<input required maxlength="80" aria-label="Campaign name" placeholder="Campaign name" bind:value={name} />
					<button type="submit" class="go" disabled={busy || !name.trim() || gm.login !== 'confirmed'}>{busy ? 'CREATING…' : 'CREATE'}</button>
				</form>
				<p class="dim small">You'll be its GM. New campaigns are private: only people you invite can see them.</p>
				{#if error}<p class="error" aria-live="polite">{error}</p>{/if}
			{:else}
				<p class="dim"><a href="/account">Sign in</a> to create a campaign of your own.</p>
			{/if}
		</Panel>
	</div>
</div>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.4rem;
	}



	.campaign {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 48px;
		padding: 0 0.75rem;
		border: 1px solid var(--frame-dim);
		background: var(--bg-2);
		text-decoration: none;
	}

	.campaign:hover,
	.campaign:focus-visible {
		border-color: var(--frame);
	}

	.campaign .badge {
		margin-left: auto;
	}

	.name {
		color: var(--value);
		overflow-wrap: anywhere;
	}



	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.4rem;
	}

	input {
		width: 100%;
		min-width: 0;
	}

	input,
	button {
		min-height: 44px;
	}


	.go {
		color: var(--bright);
		border-color: var(--bright-dim);
	}

	.dim {
		color: var(--muted);
	}

	.small {
		font-size: 0.8rem;
	}

	.error {
		color: var(--red-soft);
	}

	/* The campaign you're in, framed in red so it reads as "here". */




	.badge {
		font-family: var(--f-label);
		font-size: 0.55rem;
		letter-spacing: 0.12em;
		border: 1px solid var(--frame-dim);
		padding: 0.2rem 0.45rem;
		color: var(--label);
	}

	.badge.gm {
		color: var(--red);
		border-color: var(--red);
	}





	.hq {
		display: grid;
		gap: 0 clamp(1rem, 3vw, 2.5rem);
		align-items: start;
	}

	.col {
		min-width: 0;
	}

	@media (min-width: 1000px) {
		.hq {
			grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
		}
	}







</style>
