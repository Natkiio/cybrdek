<script lang="ts">
	import { untrack } from 'svelte';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { loadPortrait, preparePortrait, removePortrait, savePortrait } from '#lib/portraits.ts';

	let { id, name, editable = false }: { id: string; name: string; editable?: boolean } = $props();
	let url = $state<string | null>(null);
	let busy = $state(false);
	let error = $state('');
	let generation = 0;
	const initials = $derived((() => {
		const words = name.trim().split(/\s+/).filter(Boolean);
		return ((words.length > 1 ? words.map(word => word[0]).join('') : words[0]) ?? '').slice(0, 2).toUpperCase() || '??';
	})());

	async function refresh(owner: string, characterId: string) {
		const mine = ++generation;
		const blob = await loadPortrait(owner, characterId, gm.login === 'confirmed');
		if (mine !== generation) return;
		if (url) URL.revokeObjectURL(url);
		url = blob ? URL.createObjectURL(blob) : null;
	}

	$effect(() => {
		const owner = gm.userId;
		const characterId = id;
		const ready = gm.session;
		void gm.login; // look in the cloud once the login is confirmed
		untrack(() => {
			if (url) URL.revokeObjectURL(url);
			url = null;
			generation++;
			if (owner && ready) void refresh(owner, characterId);
		});
		return () => { generation++; if (url) URL.revokeObjectURL(url); };
	});

	$effect(() => {
		const owner = gm.userId;
		const characterId = id;
		const changed = (event: Event) => {
			const detail = (event as CustomEvent<{ owner: string; id: string }>).detail;
			if (detail.owner === owner && detail.id === characterId && owner) void refresh(owner, characterId);
		};
		window.addEventListener('portrait-changed', changed);
		return () => window.removeEventListener('portrait-changed', changed);
	});

	async function choose(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		const owner = gm.userId;
		if (!file || !owner) return;
		busy = true;
		error = '';
		try { error = await savePortrait(owner, id, await preparePortrait(file)) ?? ''; }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Portrait upload failed.'; }
		busy = false;
	}

	async function remove() {
		const owner = gm.userId;
		if (!owner) return;
		busy = true;
		error = await removePortrait(owner, id) ?? '';
		busy = false;
	}
</script>

<div class="portrait-block">
	<div class="portrait" aria-label="Portrait of {name}">
		{#if url}<img src={url} alt="" />{:else}<span aria-hidden="true">{initials}</span>{/if}
	</div>
	{#if editable}
		<div class="controls">
			{#if gm.userId}
				<label class:disabled={busy}>{url ? 'REPLACE PORTRAIT' : 'ADD PORTRAIT'}<input aria-label="Choose portrait image" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onchange={choose} /></label>
				{#if url}<button type="button" disabled={busy} onclick={remove}>REMOVE PORTRAIT</button>{/if}
			{:else}<small>Portraits need an account.</small>{/if}
			{#if error}<small class="error" role="alert">{error}</small>{/if}
		</div>
	{/if}
</div>

<style>
	.portrait-block { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
	.portrait { width: 4rem; height: 4rem; flex: none; display: grid; place-items: center; overflow: hidden; border: 1px solid var(--red); background: var(--bg-2); color: var(--red); font-family: var(--f-label); font-size: 1.25rem; }
	.portrait img { width: 100%; height: 100%; object-fit: cover; }
	.controls { display: grid; gap: 0.25rem; }
	label, button { display: inline-flex; align-items: center; min-height: 44px; cursor: pointer; color: var(--red); font: inherit; font-size: 0.7rem; background: none; border: 0; padding: 0; }
	label.disabled { opacity: 0.5; }
	input { position: absolute; width: 1px; height: 1px; opacity: 0; }
	small { color: var(--muted); font-size: 0.7rem; }
	.error { color: var(--red); }
</style>
