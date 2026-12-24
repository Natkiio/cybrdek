<script lang="ts">
	// The phone menu (#214): a full-screen modal <dialog>. showModal() keeps focus
	// inside and makes the page behind it inert; Escape and ✕ close it, and focus
	// goes back to the menu button that opened it.
	import { afterNavigate } from '$app/navigation';
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		opener,
		fallback,
		children
	}: {
		open?: boolean;
		opener?: HTMLElement;
		/** Where focus goes if the opener is hidden by then (the window grew to laptop width). */
		fallback?: HTMLElement;
		children: Snippet;
	} = $props();

	let dialog = $state<HTMLDialogElement>();

	afterNavigate(() => (open = false));

	// Laptops have no drawer: if the window grows past the breakpoint, close it.
	$effect(() => {
		const wide = matchMedia('(min-width: 900px)');
		const onchange = () => {
			if (wide.matches) open = false;
		};
		wide.addEventListener('change', onchange);
		return () => wide.removeEventListener('change', onchange);
	});

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) {
			dialog.close();
			(opener?.checkVisibility() ? opener : fallback)?.focus();
		}
	});
</script>

<!-- Escape fires the dialog's own close; keep `open` in step with it. -->
<dialog id="site-menu" bind:this={dialog} aria-label="Menu" onclose={() => (open = false)}>
	{#if open}
		<div class="top">
			<a href="/" class="brand">CYBRDEK://</a>
			<button type="button" class="close" aria-label="Close menu" onclick={() => (open = false)}>
				<svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true"><path d="M2 0l14 14M16 0L2 14" /></svg>
			</button>
		</div>
		<nav class="body" aria-label="Main">
			{@render children()}
		</nav>
	{/if}
</dialog>

<style>
	dialog {
		position: fixed;
		inset: 0;
		width: 100%;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: none;
		background: var(--bg-1);
		color: var(--value);
		overflow-y: auto;
	}

	dialog::backdrop {
		background: var(--bg-0);
	}

	.top {
		position: sticky;
		top: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 3.5rem;
		padding: 0.35rem 0.75rem 0.35rem 1rem;
		background: var(--bg-1);
		border-bottom: 1px solid var(--red);
	}

	.brand {
		border-bottom: none;
		font-family: var(--f-label);
		font-size: 0.66rem;
		letter-spacing: 0.06em;
		color: var(--red);
	}

	.close {
		width: 44px;
		height: 44px;
		padding: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--red);
		border-color: var(--red);
	}

	.close path {
		stroke: var(--ink-on-red);
		stroke-width: 2;
		fill: none;
	}

	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.5rem;
		padding: 0.5rem 0.75rem 2rem;
	}
</style>
