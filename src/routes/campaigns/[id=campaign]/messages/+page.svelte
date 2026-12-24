<script lang="ts">
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { listReceived } from '#lib/messages/api.ts';
	import { newestMessages, type CampaignMessage } from '#lib/messages/logic.ts';
	import MessageImage from '#lib/components/messages/MessageImage.svelte';

	let messages = $state<CampaignMessage[]>([]);
	let loading = $state(false);
	let error = $state('');
	let generation = 0;
	$effect(() => {
		const user = gm.userId;
		const mine = ++generation;
		messages = [];
		error = '';
		loading = !!user;
		if (user) void load(user, mine);
		return () => { ++generation; };
	});
	async function load(user: string, mine: number) {
		try {
			const received = await listReceived(user);
			if (mine === generation) messages = received;
		} catch {
			if (mine === generation) error = 'Could not load messages. Check your connection.';
		} finally { if (mine === generation) loading = false; }
	}
</script>

<svelte:head><title>MESSAGES // CYBRDEK</title></svelte:head>
<h1>MESSAGES</h1>
{#if !gm.session}<p class="dim">CHECKING SESSION…</p>
{:else if !gm.userId}<p class="dim">Sign in to read private transmissions.</p><a class="sign-in" href="/account">SIGN IN</a>
{:else}
	<p class="dim">Private transmissions sent to your account.</p>
	<button type="button" onclick={() => load(gm.userId!, generation)}>REFRESH</button>
	{#if loading}<p class="dim">LOADING…</p>{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if !loading && !messages.length}<p class="dim">No transmissions yet.</p>{/if}
	<ul>
		{#each newestMessages(messages) as message (message.id)}
			<li>
				<p class="meta">{message.read_at ? 'READ' : 'UNREAD'} · {new Date(message.created_at).toLocaleString()}</p>
				<h2>FROM: {message.from_label}</h2>
				<p class="body">{message.body}</p>
				{#if message.image_path}<MessageImage path={message.image_path} />{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	.dim, .meta { color: var(--muted); }
	.error { color: var(--red-soft); }
	.sign-in { display: inline-flex; min-height: 44px; align-items: center; padding: 0 0.9rem; border: 1px solid var(--red-dim); }
	button { min-height: 44px; }
	ul { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 1rem; }
	li { min-width: 0; padding: 1rem; border: 1px solid var(--frame-dim); }
	h2 { color: var(--bright); font-size: 0.8rem; overflow-wrap: anywhere; }
	.meta { font-size: 0.75rem; }
	.body { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
