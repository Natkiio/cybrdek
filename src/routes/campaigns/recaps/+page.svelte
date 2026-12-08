<script lang="ts">
	import Panel from '#lib/components/Panel.svelte';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { listEntries } from '#lib/lore/api.ts';
	import { latestOnly } from '#lib/lore/latest.ts';
	import { renderBody } from '#lib/lore/render.ts';
	import type { LoreEntry } from '#lib/lore/types.ts';
	import { createRecap, deleteRecap, listRecaps, saveRecap } from '#lib/recaps/api.ts';
	import {
		appendLoreLink, chronological, formatSessionDate, localToday, MAX_RECAP_BODY, MAX_RECAP_TITLE,
		validateRecap, type Recap
	} from '#lib/recaps/logic.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let recaps = $state.raw<Recap[]>([]);
	let lore = $state.raw<LoreEntry[]>([]);
	let loading = $state(true);
	let error = $state('');
	let newestFirst = $state(false);

	// The editor: null = closed, 'new' = a fresh recap, otherwise the recap's id.
	let editing = $state<string | null>(null);
	let date = $state('');
	let title = $state('');
	let body = $state('');
	let loreToLink = $state('');
	let formError = $state('');
	let saving = $state(false);
	let confirmDelete = $state<string | null>(null);

	const timeline = $derived(newestFirst ? chronological(recaps).reverse() : chronological(recaps));
	// Only lore this reader may open becomes a link; the rest stays plain text.
	const known = $derived(new Set(lore.map((entry) => entry.slug)));
	const loreTitles = $derived([...lore].sort((a, b) => a.title.localeCompare(b.title)));

	const latest = latestOnly();

	// Who is signed in, their GM status and the campaign decide what RLS returns.
	// Clear first, so a previous account's recaps never stay on screen.
	$effect(() => {
		const user = gm.userId;
		const campaignId = campaign.id;
		void gm.isGm;
		const current = latest.begin();
		recaps = [];
		lore = [];
		error = '';
		closeEditor();
		if (!gm.session || !user) { loading = !gm.session; return; }
		loading = true;
		void (async () => {
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				if (current()) { error = 'OFFLINE: recaps need a connection.'; loading = false; }
				return;
			}
			try {
				const [found, loreList] = await Promise.all([listRecaps(campaignId), listEntries()]);
				if (!current()) return;
				recaps = found;
				lore = loreList.entries;
			} catch {
				if (current()) error = 'Could not load recaps. Check your connection and retry.';
			} finally {
				if (current()) loading = false;
			}
		})();
	});

	function closeEditor() {
		editing = null;
		formError = '';
		loreToLink = '';
	}

	function startNew() {
		editing = 'new';
		date = localToday();
		title = '';
		body = '';
		formError = '';
		confirmDelete = null;
	}

	function startEdit(recap: Recap) {
		editing = recap.id;
		date = recap.session_date;
		title = recap.title;
		body = recap.body;
		formError = '';
		confirmDelete = null;
	}

	function addLoreLink() {
		const entry = lore.find((item) => item.slug === loreToLink);
		if (!entry) return;
		body = appendLoreLink(body, entry.title).slice(0, MAX_RECAP_BODY);
		loreToLink = '';
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const draft = { session_date: date, title, body };
		const problem = validateRecap(draft);
		if (problem) { formError = problem; return; }
		const id = editing;
		const current = latest.begin();
		const campaignId = campaign.id;
		saving = true;
		formError = '';
		try {
			const saved = id === 'new' || !id
				? await createRecap(campaignId, draft)
				: await saveRecap(campaignId, id, draft);
			if (!current()) return;
			recaps = [...recaps.filter((recap) => recap.id !== saved.id), saved];
			closeEditor();
		} catch (cause) {
			if (current()) formError = cause instanceof Error ? cause.message : 'Could not save the recap.';
		} finally {
			saving = false;
		}
	}

	async function remove(id: string) {
		const current = latest.begin();
		saving = true;
		error = '';
		try {
			await deleteRecap(campaign.id, id);
			if (!current()) return;
			recaps = recaps.filter((recap) => recap.id !== id);
			confirmDelete = null;
			if (editing === id) closeEditor();
		} catch (cause) {
			if (current()) error = cause instanceof Error ? cause.message : 'Could not delete the recap.';
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>TIMELINE // CYBRDEK</title></svelte:head>

<p class="back"><a href="/campaigns">‹ CAMPAIGN</a></p>
<h1>TIMELINE</h1>
<p class="dim">Session recaps for <strong>{campaign.name}</strong>.</p>

{#snippet editor(heading: string)}
	<form class="editor" aria-label={heading} onsubmit={save}>
		<label for="recap-date">SESSION DATE</label>
		<input id="recap-date" type="date" required bind:value={date} />
		<label for="recap-title">TITLE</label>
		<input id="recap-title" required maxlength={MAX_RECAP_TITLE} bind:value={title} />
		<label for="recap-body">WHAT HAPPENED</label>
		<textarea id="recap-body" maxlength={MAX_RECAP_BODY} bind:value={body} aria-describedby="recap-hint"></textarea>
		<p id="recap-hint" class="dim small">
			Link lore with [[Entry title]]. Players only see links to lore they can open. {body.length}/{MAX_RECAP_BODY}
		</p>
		{#if loreTitles.length}
			<div class="lore-link">
				<select aria-label="Lore entry to link" bind:value={loreToLink}>
					<option value="">Choose lore to link…</option>
					{#each loreTitles as entry (entry.id)}
						<option value={entry.slug}>{entry.title}{entry.visible ? '' : ' (GM only)'}</option>
					{/each}
				</select>
				<button type="button" onclick={addLoreLink} disabled={!loreToLink}>LINK LORE</button>
			</div>
		{/if}
		{#if formError}<p class="error" role="alert">{formError}</p>{/if}
		<div class="actions">
			<button type="submit" class="go" disabled={saving}>{saving ? 'SAVING…' : 'SAVE RECAP'}</button>
			<button type="button" onclick={closeEditor} disabled={saving}>CANCEL</button>
		</div>
	</form>
{/snippet}

{#if !gm.session}
	<p class="dim">CHECKING SESSION…</p>
{:else if !gm.userId}
	<p class="dim">Sign in to read your campaign's recaps.</p>
	<a class="button" href="/account">SIGN IN</a>
{:else}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<div class="toolbar">
		{#if gm.isGm && editing !== 'new'}
			<button type="button" class="go" onclick={startNew} disabled={loading}>+ NEW RECAP</button>
		{/if}
		{#if recaps.length > 1}
			<label class="order"><input type="checkbox" bind:checked={newestFirst} /> NEWEST FIRST</label>
		{/if}
	</div>

	{#if gm.isGm && editing === 'new'}
		<Panel title="NEW RECAP">{@render editor('New recap')}</Panel>
	{/if}

	{#if loading}
		<p class="dim">LOADING…</p>
	{:else if !error && !recaps.length}
		<p class="dim">
			{gm.isGm ? 'No recaps yet. Write one after each session to build the timeline.' : 'No recaps yet. Your GM adds one after each session.'}
		</p>
	{:else}
		<ol class="timeline" aria-label="Campaign timeline">
			{#each timeline as recap (recap.id)}
				<li>
					<article aria-labelledby="recap-{recap.id}">
						<time datetime={recap.session_date}>{formatSessionDate(recap.session_date)}</time>
						{#if editing === recap.id}
							{@render editor(`Edit ${recap.title}`)}
						{:else}
							<h2 id="recap-{recap.id}">{recap.title}</h2>
							{#if recap.body.trim()}
								<!-- Sanitised by DOMPurify in renderBody. -->
								<div class="body">{@html renderBody(recap.body, known)}</div>
							{/if}
							{#if gm.isGm}
								<div class="actions">
									{#if confirmDelete === recap.id}
										<button type="button" class="danger" onclick={() => remove(recap.id)} disabled={saving}>CONFIRM DELETE</button>
										<button type="button" onclick={() => (confirmDelete = null)}>CANCEL</button>
									{:else}
										<button type="button" onclick={() => startEdit(recap)} aria-label="Edit {recap.title}">EDIT</button>
										<button type="button" class="danger" onclick={() => (confirmDelete = recap.id)} aria-label="Delete {recap.title}">DELETE</button>
									{/if}
								</div>
							{/if}
						{/if}
					</article>
				</li>
			{/each}
		</ol>
	{/if}
{/if}

<style>
	.back { margin: 0 0 0.5rem; font-family: var(--f-label); font-size: 0.6rem; letter-spacing: 0.12em; }
	.back a { display: inline-flex; align-items: center; min-height: 44px; }
	.dim { color: var(--muted); }
	.small { font-size: 0.8rem; }
	.error { color: var(--red-soft); overflow-wrap: anywhere; }
	strong { color: var(--value); }
	button, input, select, .button { min-height: 44px; }
	.button { display: inline-flex; align-items: center; padding: 0 0.9rem; border: 1px solid var(--red-dim); }
	.go { color: var(--bright); border-color: var(--bright-dim); }
	.danger { color: var(--red-soft); border-color: var(--red-dim); }
	.toolbar, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 1rem 0; }
	.order { display: inline-flex; align-items: center; gap: 0.5rem; min-height: 44px; cursor: pointer; }
	.order input { width: 20px; height: 20px; min-height: 0; accent-color: var(--red); }

	.editor { display: grid; gap: 0.4rem; min-width: 0; }
	.editor label { color: var(--label); font-size: 0.75rem; }
	.editor input, .editor textarea, .editor select { width: 100%; min-width: 0; }
	textarea { min-height: 10rem; resize: vertical; }
	.lore-link { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.4rem; }

	/* A vertical rail with a dot per session. */
	.timeline { list-style: none; margin: 0; padding: 0 0 0 1.1rem; border-left: 1px solid var(--frame-dim); display: grid; gap: 1.5rem; max-width: 48rem; }
	.timeline li { position: relative; min-width: 0; }
	.timeline li::before {
		content: ''; position: absolute; left: calc(-1.1rem - 5px); top: 0.3rem;
		width: 9px; height: 9px; background: var(--red); box-shadow: 0 0 6px var(--red-glow);
	}
	time { font-family: var(--f-label); font-size: 0.6rem; letter-spacing: 0.14em; color: var(--red); }
	article h2 { margin: 0.3rem 0 0.4rem; font-size: 1rem; color: var(--bright); overflow-wrap: anywhere; }
	.body { line-height: 1.6; overflow-wrap: anywhere; color: var(--value); }
	.body :global(p) { margin: 0.3rem 0; }
	.body :global(a) { color: var(--bright); text-decoration: underline; }
	.body :global(img) { max-width: 100%; }
	.timeline .actions { margin: 0.5rem 0 0; }
</style>
