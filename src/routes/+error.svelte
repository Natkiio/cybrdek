<script lang="ts">
	// SvelteKit shows this page inside the layout (top bar and all) whenever a
	// page can't load: an unknown address, or data that breaks a page (#101).
	// `page` from $app/state is a rune-backed object, so it updates by itself.
	import { page } from '$app/state';

	const notFound = $derived(page.status === 404);
	// navigator only exists in the browser; during a server render assume online.
	let offline = $state(false);
	$effect(() => {
		const update = () => (offline = !navigator.onLine);
		update();
		window.addEventListener('online', update);
		window.addEventListener('offline', update);
		return () => {
			window.removeEventListener('online', update);
			window.removeEventListener('offline', update);
		};
	});
</script>

<svelte:head><title>{notFound ? 'NOT FOUND' : 'ERROR'} // CYBRDEK</title></svelte:head>

<section class="fault" aria-labelledby="fault-title">
	<p class="code" aria-hidden="true">// ERR {page.status}</p>
	<h1 id="fault-title">{notFound ? 'NO SUCH ADDRESS' : 'SYSTEM FAULT'}</h1>
	{#if notFound}
		<p><span class="prompt" aria-hidden="true">&gt;</span> Nothing lives at <code>{page.url.pathname}</code>.</p>
	{:else}
		<p><span class="prompt" aria-hidden="true">&gt;</span> This page hit something it couldn't read and stopped.</p>
		<p class="dim">Your characters and rolls are safe. Try again; if it keeps happening, report it with the page you were on.</p>
	{/if}
	{#if offline}<p class="dim" role="status">You're offline. Pages you haven't opened before need a connection.</p>{/if}
	<div class="actions">
		{#if !notFound}<button type="button" onclick={() => location.reload()}>[ RETRY ]</button>{/if}
		<a class="action-link" href="/">[ HOME ]</a>
		{#if !notFound}<a class="action-link" href="https://github.com/Natkiio/cybrdek/issues" rel="noreferrer">[ REPORT ]</a>{/if}
	</div>
</section>

<style>
	.fault {
		max-width: 36rem;
		margin: 2rem 0;
		padding: 1.25rem 1rem;
		border-left: 2px solid var(--red);
		background: var(--bg-1);
	}
	.code {
		margin: 0;
		font-family: var(--f-label);
		font-size: 0.7rem;
		letter-spacing: 0.14em;
		color: var(--red);
	}
	h1 {
		margin: 0.4rem 0 1rem;
		color: var(--bright);
	}
	p {
		margin: 0.5rem 0;
		overflow-wrap: anywhere;
	}
	.prompt {
		color: var(--red);
	}
	code {
		color: var(--bright);
	}
	.dim {
		color: var(--muted);
		font-size: 0.85rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1.25rem;
	}
	button {
		min-height: 44px;
		font-family: var(--f-label);
		font-size: 0.65rem;
		letter-spacing: 0.1em;
	}
</style>
