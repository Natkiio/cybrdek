<script lang="ts">
	// A laptop dropdown (#214): a disclosure button over a list of ordinary links.
	// Closes on navigation, Escape, a click outside or tabbing away.
	// Opening leaves focus on the button (the disclosure pattern); Tab moves into
	// the list. The walkthrough said focus moves in on open: this is the agreed
	// change, since these are plain links, not an ARIA menu.
	import { afterNavigate } from '$app/navigation';
	import type { Snippet } from 'svelte';

	let {
		label,
		name,
		current = false,
		align = 'left',
		variant = 'text',
		children
	}: {
		label: string;
		/** The button's accessible name, when the visible label isn't enough (the account initials). */
		name?: string;
		current?: boolean;
		align?: 'left' | 'right';
		variant?: 'text' | 'avatar';
		children: Snippet;
	} = $props();

	const id = $props.id();
	let open = $state(false);
	let root = $state<HTMLElement>();
	let button = $state<HTMLButtonElement>();

	afterNavigate(() => (open = false));

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !open) return;
		const focusInside = root?.contains(document.activeElement);
		open = false;
		if (focusInside) button?.focus();
	}

	function onpointerdown(event: PointerEvent) {
		if (open && !root?.contains(event.target as Node)) open = false;
	}

	function onfocusout(event: FocusEvent) {
		if (open && !root?.contains(event.relatedTarget as Node | null)) open = false;
	}
</script>

<svelte:window {onkeydown} {onpointerdown} />

<div class="nav-menu" bind:this={root} {onfocusout}>
	<button
		bind:this={button}
		type="button"
		class={variant}
		class:on-page={current}
		aria-label={name}
		aria-expanded={open}
		aria-controls={id}
		onclick={() => (open = !open)}
	>
		{label}{#if variant === 'text'}<span class="caret" aria-hidden="true">▾</span>{/if}
	</button>
	{#if open}
		<div class="pop" class:right={align === 'right'} {id}>
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.nav-menu {
		position: relative;
	}

	button.text {
		min-height: 44px;
		padding: 0.4rem 0 0.25rem;
		background: none;
		border: none;
		border-bottom: 2px solid transparent;
		color: var(--label);
		font-family: var(--f-mono);
		font-size: 0.8rem;
		letter-spacing: 0.1em;
		white-space: nowrap;
	}

	button.text:hover,
	button.text:focus-visible,
	button.text[aria-expanded='true'] {
		color: var(--value);
		box-shadow: none;
	}

	button.text:focus-visible {
		outline: 2px dashed var(--value);
		outline-offset: 2px;
	}

	button.text.on-page {
		color: var(--red);
		border-bottom-color: var(--red);
	}

	.caret {
		margin-left: 0.3rem;
		color: var(--muted);
	}

	button.avatar {
		width: 44px;
		height: 44px;
		padding: 0;
		border: 1px solid var(--red);
		background: var(--bg-2);
		color: var(--red);
		font-family: var(--f-label);
		font-size: 0.62rem;
	}

	button.avatar.on-page,
	button.avatar[aria-expanded='true'] {
		background: var(--red);
		color: var(--ink-on-red);
	}

	.pop {
		position: absolute;
		top: calc(100% + 0.4rem);
		left: 0;
		z-index: 60;
		width: max-content;
		min-width: 15rem;
		max-width: min(22rem, 90vw);
		max-height: calc(100dvh - 5rem);
		overflow-y: auto;
		padding: 0.4rem;
		background: var(--bg-1);
		border: 1px solid var(--frame);
		box-shadow: 0 12px 30px var(--bg-0);
	}

	.pop.right {
		left: auto;
		right: 0;
	}

	@media (prefers-reduced-motion: no-preference) {
		.pop {
			animation: drop 0.14s ease;
		}

		@keyframes drop {
			from {
				opacity: 0;
				transform: translateY(-4px);
			}
		}
	}
</style>
