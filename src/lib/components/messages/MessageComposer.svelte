<script lang="ts">
	import Panel from '#lib/components/Panel.svelte';
	import { listRecipients, listSent, sendMessage, type MessageRecipient } from '#lib/messages/api.ts';
	import { MAX_FROM_LABEL, MAX_MESSAGE, newestMessages, type CampaignMessage } from '#lib/messages/logic.ts';

	let { campaignId }: { campaignId: string } = $props();
	let recipients = $state<MessageRecipient[]>([]);
	let sent = $state<CampaignMessage[]>([]);
	let recipient = $state('');
	let from = $state('UNKNOWN NUMBER');
	let body = $state('');
	let image = $state<File | null>(null);
	let fileInput = $state<HTMLInputElement>();
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');
	let loaded = $state(false);

	$effect(() => {
		void campaignId;
		void load();
	});

	async function load() {
		try {
			const [players, messages] = await Promise.all([listRecipients(campaignId), listSent(campaignId)]);
			recipients = players;
			sent = messages;
			error = '';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not load messages.';
		} finally { loaded = true; }
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		notice = '';
		try {
			const message = await sendMessage(campaignId, recipient, from, body, image);
			sent = newestMessages([message, ...sent]);
			body = '';
			image = null;
			if (fileInput) fileInput.value = '';
			notice = 'MESSAGE SENT';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not send the message.';
		} finally { busy = false; }
	}

	const nameOf = (id: string) => recipients.find((player) => player.user_id === id)?.display_name || `PLAYER ${id.slice(0, 8)}`;
</script>

<Panel title="SEND MESSAGE">
	<p class="dim">Send a private transmission to one player in this campaign.</p>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	<form onsubmit={send}>
		<label for="message-recipient">PLAYER</label>
		<select id="message-recipient" bind:value={recipient} required disabled={!loaded || busy}>
			<option value="">CHOOSE PLAYER</option>
			{#each recipients as player (player.user_id)}
				<option value={player.user_id}>{player.display_name || `PLAYER ${player.user_id.slice(0, 8)}`}</option>
			{/each}
		</select>
		<label for="message-from">FROM</label>
		<input id="message-from" bind:value={from} maxlength={MAX_FROM_LABEL} required disabled={busy} />
		<label for="message-body">MESSAGE</label>
		<textarea id="message-body" bind:value={body} maxlength={MAX_MESSAGE} required disabled={busy}></textarea>
		<label for="message-image">IMAGE (OPTIONAL · PNG, JPEG OR WEBP · 2 MB MAX)</label>
		<input id="message-image" type="file" accept="image/png,image/jpeg,image/webp" bind:this={fileInput}
			onchange={(event) => (image = event.currentTarget.files?.[0] ?? null)} disabled={busy} />
		<button type="submit" disabled={busy || !recipients.length}>{busy ? 'SENDING…' : 'SEND'}</button>
	</form>
	{#if loaded && !recipients.length}<p class="dim">No players have joined this campaign yet.</p>{/if}
	<h3>SENT MESSAGES</h3>
	<button type="button" class="refresh" onclick={load}>REFRESH SENT</button>
	{#if loaded && !sent.length}<p class="dim">Nothing sent yet.</p>{/if}
	<ul>
		{#each newestMessages(sent) as message (message.id)}
			<li><strong>{message.from_label}</strong> → {nameOf(message.recipient)}
				<span class="dim">{message.read_at ? 'READ' : 'UNREAD'} · {new Date(message.created_at).toLocaleString()}</span>
				<p>{message.body}</p>
			</li>
		{/each}
	</ul>
</Panel>

<style>
	form { display: grid; gap: 0.5rem; min-width: 0; }
	form > label { color: var(--label); font-size: 0.75rem; }
	input, select, textarea { width: 100%; min-width: 0; }
	input[type='file'] { overflow: hidden; }
	textarea { min-height: 8rem; resize: vertical; }
	button { min-height: 44px; justify-self: start; }
	.refresh { margin-bottom: 0.75rem; }
	h3 { margin-top: 1.5rem; }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
	li { border: 1px solid var(--frame-dim); padding: 0.75rem; overflow-wrap: anywhere; }
	li span { display: block; font-size: 0.75rem; }
	li p { white-space: pre-wrap; margin: 0.5rem 0 0; }
	.dim { color: var(--muted); }
	.error { color: var(--red-soft); }
	.notice { color: var(--bright); }
</style>
