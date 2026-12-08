<script lang="ts">
	// GM: connect the campaign's Discord channel (#86). The URL is pasted once
	// and never shown again, so a player looking over the GM's shoulder later
	// can't copy it.
	import Panel from '#lib/components/Panel.svelte';
	import { discordStatus, postToDiscord, refreshDiscord, setWebhook, type DiscordStatus } from '#lib/discord/api.svelte.ts';

	let { campaignId }: { campaignId: string } = $props();

	let status = $state<DiscordStatus | null>(null);
	let url = $state('');
	let busy = $state(false);
	let message = $state('');
	let error = $state('');
	let confirming = $state(false);

	async function load() {
		status = await discordStatus(campaignId);
	}
	$effect(() => {
		void campaignId;
		void load();
	});

	async function run(work: () => Promise<string | null>, done: string) {
		busy = true;
		message = error = '';
		const problem = await work();
		busy = false;
		if (problem) error = problem;
		else message = done;
		await load();
		await refreshDiscord(campaignId);
	}

	function save(event: SubmitEvent) {
		event.preventDefault();
		void run(async () => {
			const problem = await setWebhook(campaignId, url);
			if (!problem) url = '';
			return problem;
		}, 'Connected. Send a test to check the channel.');
	}
</script>

<Panel title="DISCORD">
	{#if status?.connected}
		<p><span class="on">CONNECTED</span> <span class="dim">webhook {status.hint}</span></p>
		<p class="dim">Players can post their shared rolls to the channel from the roll log. Pings (@everyone, @here) are always off.</p>
		<div class="row">
			<button type="button" disabled={busy} onclick={() => run(() => postToDiscord(campaignId, 'test'), 'Test sent. Check the channel.')}>SEND TEST</button>
			{#if confirming}
				<button type="button" class="danger" disabled={busy} onclick={() => { confirming = false; void run(() => setWebhook(campaignId, null), 'Disconnected.'); }}>YES, DISCONNECT</button>
				<button type="button" disabled={busy} onclick={() => (confirming = false)}>KEEP</button>
			{:else}
				<button type="button" disabled={busy} onclick={() => (confirming = true)}>DISCONNECT</button>
			{/if}
		</div>
	{:else if status}
		<p class="dim">Post rolls to your group's Discord. In Discord: Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.</p>
	{/if}
	{#if status}
		<form class="row" onsubmit={save}>
			<input type="password" autocomplete="off" spellcheck="false" aria-label="Discord webhook URL"
				placeholder={status.connected ? 'paste a new URL to replace it' : 'https://discord.com/api/webhooks/…'} bind:value={url} disabled={busy} />
			<button type="submit" disabled={busy || !url.trim()}>{status.connected ? 'REPLACE' : 'CONNECT'}</button>
		</form>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if message}<p class="message" role="status">{message}</p>{/if}
</Panel>

<style>
	p { margin: 0.4rem 0; }
	.on { color: var(--red); font-family: var(--f-label); font-size: 0.7rem; letter-spacing: 0.14em; }
	.dim { color: var(--muted); font-size: 0.85rem; }
	.row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.5rem 0; }
	.row input { flex: 1 1 12rem; min-width: 0; }
	input, button { min-height: 44px; }
	.danger { border-color: var(--red); color: var(--red-soft); }
	.error { color: var(--red-soft); }
	.message { color: var(--bright); border-left: 2px solid var(--red); padding-left: 0.6rem; }
</style>
