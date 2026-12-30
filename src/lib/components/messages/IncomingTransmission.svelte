<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { listReceived, markRead, watchMessages } from '#lib/messages/api.ts';
	import { unreadQueue, type CampaignMessage } from '#lib/messages/logic.ts';
	import MessageImage from './MessageImage.svelte';

	let messages = $state<CampaignMessage[]>([]);
	let error = $state('');
	let busy = $state(false);
	let revealed = $state(0);
	let glitch = $state(false);
	let dialog = $state<HTMLElement>();
	let dismissButton = $state<HTMLButtonElement>();
	let priorFocus: HTMLElement | null = null;
	let generation = 0;
	const active = $derived(unreadQueue(messages)[0]);
	// A refetch rebuilds every message object; only a different message restarts the reveal.
	const activeId = $derived(active?.id);

	$effect(() => {
		const user = gm.userId;
		const mine = ++generation;
		messages = [];
		error = '';
		if (!user || gm.login !== 'confirmed') return;
		void refresh(user, mine);
		const stop = watchMessages(user, () => { void refresh(user, mine); });
		return () => { ++generation; stop(); };
	});

	async function refresh(user: string, mine: number) {
		try {
			const next = await listReceived(user);
			if (mine === generation) messages = next;
		} catch {
			// The message list remains available on the MESSAGES page for retry.
		}
	}

	$effect(() => {
		void activeId;
		const message = untrack(() => active);
		if (!message) {
			if (priorFocus?.isConnected) {
				if (priorFocus === document.body && !priorFocus.hasAttribute('tabindex')) {
					priorFocus.setAttribute('tabindex', '-1');
					priorFocus.focus();
					priorFocus.removeAttribute('tabindex');
				} else priorFocus.focus();
			}
			priorFocus = null;
			return;
		}
		if (!priorFocus) priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		revealed = reduced ? message.body.length : 0;
		glitch = !reduced;
		void tick().then(() => dialog?.focus());
		if (reduced) return;
		const start = setTimeout(() => { glitch = false; }, 250);
		const step = Math.max(1, Math.ceil(message.body.length / 80));
		const reveal = setInterval(() => {
			revealed = Math.min(message.body.length, revealed + step);
			if (revealed === message.body.length) clearInterval(reveal);
		}, 30);
		return () => { clearTimeout(start); clearInterval(reveal); };
	});

	async function dismiss() {
		if (!active || !gm.userId || busy) return;
		busy = true;
		error = '';
		try {
			await markRead(active.id, gm.userId);
			messages = messages.map((message) => message.id === active.id ? { ...message, read_at: new Date().toISOString() } : message);
		} catch {
			error = 'Could not mark this message read. Try again.';
		} finally { busy = false; }
	}

	function onKey(event: KeyboardEvent) {
		if (event.key === 'Escape') { event.preventDefault(); void dismiss(); }
		if (event.key === 'Tab') { event.preventDefault(); dismissButton?.focus(); }
	}
</script>

{#if active}
	<div class="veil">
		<div class="terminal" class:glitch role="alertdialog" aria-modal="true" aria-labelledby="transmission-heading"
			aria-describedby="transmission-body" tabindex="-1" bind:this={dialog} onkeydown={onKey}>
			<p class="signal">SIGNAL INTERCEPTED // {unreadQueue(messages).length} UNREAD</p>
			<h2 id="transmission-heading">INCOMING TRANSMISSION</h2>
			<p class="from">FROM: {active.from_label}</p>
			<p id="transmission-body" class="sr-only">{active.body}</p>
			<p class="body" aria-hidden="true">{active.body.slice(0, revealed)}<span class="cursor" aria-hidden="true"></span></p>
			{#if active.image_path}<MessageImage path={active.image_path} />{/if}
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<button type="button" bind:this={dismissButton} disabled={busy} onclick={dismiss}>DISMISS</button>
		</div>
	</div>
{/if}

<style>
	.veil { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 1rem; background: var(--bg-0); overflow-y: auto; }
	.terminal { width: min(100%, 42rem); max-height: calc(100dvh - 2rem); overflow-y: auto; min-width: 0; padding: clamp(1rem, 3vw, 2rem); border: 1px solid var(--red); background: var(--bg-1); box-shadow: 0 0 24px var(--red-glow); outline: none; }
	.terminal.glitch { animation: intercept 250ms steps(2) both; }
	@keyframes intercept { 0% { transform: translateX(4px); opacity: 0.3; } 50% { transform: translateX(-3px); } 100% { transform: none; opacity: 1; } }
	.signal { color: var(--red-soft); font-size: 0.75rem; letter-spacing: 0.1em; }
	h2 { font-size: clamp(0.9rem, 3vw, 1.4rem); }
	.from { color: var(--bright); overflow-wrap: anywhere; }
	.body { min-height: 4rem; white-space: pre-wrap; overflow-wrap: anywhere; }
	button { min-height: 44px; margin-top: 1rem; }
	.error { color: var(--red-soft); }
	@media (prefers-reduced-motion: reduce) { .terminal.glitch { animation: none; } }
</style>
