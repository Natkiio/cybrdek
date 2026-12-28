<script lang="ts">
	// A campaign's overview (#214, was the "this campaign" half of /campaigns).
	// The [id] layout has already checked you're a member and opened it.
	import MyCharacterPanel from '#lib/components/campaigns/MyCharacterPanel.svelte';
	import PartyPanel from '#lib/components/campaigns/PartyPanel.svelte';
	import SessionScheduler from '#lib/components/campaigns/SessionScheduler.svelte';
	import MessageComposer from '#lib/components/messages/MessageComposer.svelte';
	import DiscordPanel from '#lib/components/campaigns/DiscordPanel.svelte';
	import Panel from '#lib/components/Panel.svelte';
	import { campaignDisplayName, setCampaignDisplayName, inviteCode, inviteLink } from '#lib/campaigns/api.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { latestOnly } from '#lib/lore/latest.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { playersUploadMaps, setPlayersUploadMaps } from '#lib/map/campaign-maps.ts';

	let link = $state('');
	let copied = $state(false);
	let displayName = $state<string | null>(null);
	let displayNameError = $state('');
	let displayNameSaved = $state(false);
	let savingDisplayName = $state(false);
	let mapUploads = $state<boolean | null>(null); // null: unknown or not the GM
	let mapUploadsError = $state('');

	const latest = latestOnly();

	async function load() {
		const current = latest.begin();
		const [code, memberName, uploads] = await Promise.all([
			gm.isGm ? inviteCode(campaign.id) : Promise.resolve(null),
			gm.userId ? campaignDisplayName(campaign.id, gm.userId) : Promise.resolve(null),
			gm.isGm ? playersUploadMaps(campaign.id) : Promise.resolve(null)
		]);
		if (!current()) return;
		mapUploads = uploads;
		displayName = memberName;
		link = code ? inviteLink(location.origin, code) : '';
	}

	// Again whenever sign-in or GM state settles.
	$effect(() => {
		void gm.userId;
		void gm.isGm;
		void load();
	});

	async function saveDisplayName(event: SubmitEvent) {
		event.preventDefault();
		if (!displayName?.trim()) return;
		savingDisplayName = true;
		displayNameSaved = false;
		displayNameError = (await setCampaignDisplayName(campaign.id, displayName)) ?? '';
		savingDisplayName = false;
		displayNameSaved = !displayNameError;
	}

	async function copy() {
		await navigator.clipboard.writeText(link);
		copied = true;
	}

	let savingMapUploads = $state(false);
	/** Save the map-upload permission; on failure the box goes back to the saved value. */
	async function toggleMapUploads(box: HTMLInputElement) {
		const allowed = box.checked;
		savingMapUploads = true; // locked until the reply, so replies can't arrive out of order
		mapUploadsError = (await setPlayersUploadMaps(campaign.id, allowed)) ?? '';
		savingMapUploads = false;
		if (mapUploadsError) box.checked = mapUploads ?? false;
		else mapUploads = allowed;
	}

	const TOOLS = [
		{ place: 'combat', icon: '⚔', label: 'COMBAT' },
		{ place: 'net', icon: '◆', label: 'NET' },
		{ place: 'map', icon: '▦', label: 'MAP' },
		{ place: 'battle', icon: '▣', label: 'BATTLE' },
		{ place: 'lore', icon: '≡', label: 'LORE' },
		{ place: 'party', icon: '◉', label: 'PARTY' },
		{ place: 'stash', icon: '¤', label: 'STASH' },
		{ place: 'messages', icon: '✉', label: 'MESSAGES' }
	];
</script>

<svelte:head><title>{campaign.name.toUpperCase()} // CYBRDEK</title></svelte:head>

<h1>OVERVIEW</h1>

<div class="hq">
	<div class="col">
		{#if gm.isGm}
			{#key `${gm.userId}:${campaign.id}`}<SessionScheduler campaignId={campaign.id} />{/key}
			<Panel title="RUN THE GAME">
				<nav class="tools" aria-label="Game tools">
					{#each TOOLS as t (t.place)}
						<a href={campaignPath(campaign.id, t.place)}><i aria-hidden="true">{t.icon}</i>{t.label}</a>
					{/each}
				</nav>
			</Panel>
		{/if}

		{#if link}
			<Panel title="INVITE PLAYERS">
				<p class="dim">Anyone with this link can join <strong>{campaign.name}</strong> as a player. They create an account to join.</p>
				<div class="copy">
					<input readonly aria-label="Invite link" value={link} onfocus={(e) => e.currentTarget.select()} />
					<button type="button" class="go" onclick={copy}>{copied ? 'COPIED' : 'COPY LINK'}</button>
				</div>
			</Panel>
		{/if}

		{#if gm.isGm}
			<!-- Keyed: a new account gets a fresh panel, never the last one's contents. -->
			{#key `${gm.userId}:${campaign.id}`}<MessageComposer campaignId={campaign.id} />{/key}
			{#key `${gm.userId}:${campaign.id}`}<PartyPanel campaignId={campaign.id} />{/key}
			{#key `${gm.userId}:${campaign.id}`}<DiscordPanel campaignId={campaign.id} />{/key}
		{:else if gm.userId}
			{#key `${gm.userId}:${campaign.id}`}
				<MyCharacterPanel userId={gm.userId} campaignId={campaign.id} campaignName={campaign.name} />
			{/key}
		{/if}
	</div>

	<div class="col">
		{#if gm.userId && displayName !== null}
			<Panel title="YOUR NAME AT THIS TABLE">
				<p class="dim small">Choose the name campaign members see beside your rolls.</p>
				<form onsubmit={saveDisplayName}>
					<input required maxlength="80" aria-label="Campaign display name" bind:value={displayName} oninput={() => (displayNameSaved = false)} />
					<button type="submit" class="go" disabled={savingDisplayName || !displayName.trim()}>{savingDisplayName ? 'SAVING…' : 'SAVE NAME'}</button>
				</form>
				{#if displayNameError}<p class="error" role="status">{displayNameError}</p>{/if}
				{#if displayNameSaved}<p class="dim" role="status">Name saved.</p>{/if}
			</Panel>
		{/if}

		{#if gm.isGm && mapUploads !== null}
			<Panel title="SETTINGS">
				<label class="setting">
					<input type="checkbox" checked={mapUploads} disabled={savingMapUploads} onchange={(e) => toggleMapUploads(e.currentTarget)} />
					Players can upload maps
				</label>
				{#if mapUploadsError}<p class="error" role="status">{mapUploadsError}</p>{/if}
			</Panel>
		{/if}
	</div>
</div>

<style>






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

	strong {
		color: var(--value);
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

	.tools {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
		gap: 0.4rem;
	}

	.tools a {
		display: grid;
		place-items: center;
		gap: 0.15rem;
		min-height: 3.5rem;
		border: 1px solid var(--frame-dim);
		background: var(--bg-2);
		font-family: var(--f-label);
		font-size: 0.6rem;
		letter-spacing: 0.1em;
		color: var(--value);
		text-decoration: none;
	}

	.tools a:hover,
	.tools a:focus-visible {
		border-color: var(--frame);
	}

	.tools i {
		font-style: normal;
		font-family: var(--f-mono);
		font-size: 1rem;
		color: var(--red);
	}

	.copy {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.4rem;
	}

	.setting {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
	}

	.setting input {
		width: auto;
		min-height: auto;
	}
</style>
