<script lang="ts">
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { createEntry, listOwnEntries, listSharedEntries, NOT_A_MEMBER, removeEntry, saveEntry } from '#lib/journal/api.ts';
	import { filterCampaign, MAX_BODY, MAX_TITLE, newestFirst, validateEntry, type JournalEntry } from '#lib/journal/logic.ts';

	let entries = $state<JournalEntry[]>([]);
	let sharedEntries = $state<JournalEntry[]>([]);
	let selectedId = $state<string | null>(null);
	let title = $state('');
	let body = $state('');
	let shared = $state(false);
	let currentOnly = $state(false);
	let status = $state('');
	let error = $state('');
	let loading = $state(true);
	let deleting = $state(false);
	let working = $state(false);
	let revision = 0;
	let savedRevision = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let inFlight: Promise<void> | undefined;
	let loadGeneration = 0;

	const selected = $derived(entries.find((entry) => entry.id === selectedId));
	const visible = $derived(filterCampaign(newestFirst(entries), currentOnly ? campaign.id : null));

	// Your own entries depend only on who is signed in, so a campaign switch or the
	// GM check answering late never clears an entry being written.
	$effect(() => {
		if (!gm.session) return;
		const user = gm.userId;
		const generation = ++loadGeneration;
		entries = [];
		selectedId = null;
		loading = !!user;
		error = '';
		if (user) void load(user, generation);
		return () => { ++loadGeneration; saveOnLeave(); };
	});

	// Entries shared with you, if you're this campaign's GM: loaded on their own.
	$effect(() => {
		const user = gm.userId;
		const campaignId = campaign.id;
		const isGm = gm.isGm;
		sharedEntries = [];
		if (!user || !isGm) return;
		let stale = false;
		listSharedEntries(campaignId)
			.then((found) => { if (!stale) sharedEntries = found.filter((entry) => entry.owner !== user); })
			.catch(() => { if (!stale) error = 'Could not load entries shared with you.'; });
		return () => { stale = true; };
	});

	async function load(user: string, generation: number) {
		try {
			const own = await listOwnEntries(user);
			if (generation !== loadGeneration) return;
			entries = own;
		} catch (cause) {
			if (generation === loadGeneration) error = cause instanceof Error ? cause.message : 'Could not load journals.';
		} finally {
			if (generation === loadGeneration) loading = false;
		}
	}

	/** Leaving mid-debounce: send the last edit now rather than drop it. */
	function saveOnLeave() {
		clearTimeout(timer);
		const user = gm.userId;
		const id = selectedId;
		const nextTitle = title.trim();
		if (!user || !id || savedRevision === revision || validateEntry(nextTitle, body)) return;
		void saveEntry(user, id, { title: nextTitle, body, shared_with_gm: shared }).catch(() => {});
	}

	async function flushSave(): Promise<boolean> {
		clearTimeout(timer);
		if (inFlight) await inFlight;
		if (savedRevision === revision) return true;
		const user = gm.userId;
		const id = selectedId;
		if (!user || !id) return false;
		inFlight = (async () => {
			while (savedRevision < revision) {
				const target = revision;
				const nextTitle = title.trim();
				const nextBody = body;
				const nextShared = shared;
				const problem = validateEntry(nextTitle, nextBody);
				if (problem) { status = `SAVE FAILED: ${problem}`; return; }
				try {
					const saved = await saveEntry(user, id, { title: nextTitle, body: nextBody, shared_with_gm: nextShared });
					entries = entries.map((entry) => entry.id === id ? saved : entry);
					savedRevision = target;
					status = savedRevision === revision ? 'SAVED' : 'SAVING…';
				} catch (cause) {
					status = cause instanceof Error && cause.message === NOT_A_MEMBER
						? `SAVE FAILED: ${NOT_A_MEMBER}`
						: 'SAVE FAILED. Check your connection and retry.';
					return;
				}
			}
		})();
		try { await inFlight; } finally { inFlight = undefined; }
		return savedRevision === revision;
	}

	function queueSave(delay = 600) {
		++revision;
		status = 'SAVING…';
		clearTimeout(timer);
		timer = setTimeout(() => { void flushSave(); }, delay);
	}

	async function choose(entry: JournalEntry) {
		if (selectedId === entry.id) return;
		if (!(await flushSave())) return;
		selectedId = entry.id;
		title = entry.title;
		body = entry.body;
		shared = entry.shared_with_gm;
		deleting = false;
		status = 'SAVED';
		revision = savedRevision = 0;
	}

	async function add() {
		if (working || !(await flushSave()) || !gm.userId) return;
		working = true;
		error = '';
		try {
			const entry = await createEntry(campaign.id);
			entries = [entry, ...entries];
			await choose(entry);
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not create the entry.';
		} finally { working = false; }
	}

	async function remove() {
		if (!selectedId || !gm.userId || working) return;
		clearTimeout(timer);
		working = true;
		try {
			await removeEntry(gm.userId, selectedId);
			entries = entries.filter((entry) => entry.id !== selectedId);
			selectedId = null;
			deleting = false;
			status = '';
			revision = savedRevision = 0;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not delete the entry.';
		} finally { working = false; }
	}
</script>

<svelte:head><title>JOURNAL // CYBRDEK</title></svelte:head>

<div class="journal">
	<h1>JOURNAL</h1>
	{#if !gm.session}
		<p class="dim">CHECKING SESSION…</p>
	{:else if !gm.userId}
		<p class="dim">Sign in to keep your private journal with your account.</p>
		<a class="sign-in" href="/account">SIGN IN</a>
	{:else}
		<p class="dim">Your notes stay private unless you share an entry with this campaign's GM.</p>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<div class="toolbar">
			<button type="button" onclick={add} disabled={working || loading}>NEW ENTRY</button>
			<label><input type="checkbox" bind:checked={currentOnly} /> CURRENT CAMPAIGN: {campaign.name}</label>
		</div>
		{#if loading}<p class="dim">LOADING…</p>{:else}
			<div class="workspace">
				<section class="list" aria-label="Your entries">
					<h2>YOUR ENTRIES</h2>
					{#if !visible.length}<p class="dim">No entries here yet.</p>{/if}
					{#each visible as entry (entry.id)}
						<button type="button" class:active={entry.id === selectedId} onclick={() => choose(entry)}>
							<strong>{entry.title}</strong>
							<small>{new Date(entry.created_at).toLocaleDateString()}{entry.shared_with_gm ? ' · SHARED WITH GM' : ''}</small>
						</button>
					{/each}
				</section>
				{#if selected}
					<section class="editor" aria-label="Edit entry">
						<h2>ENTRY</h2>
						<label for="journal-title">TITLE</label>
						<input id="journal-title" maxlength={MAX_TITLE} bind:value={title} oninput={() => queueSave()} />
						<label for="journal-body">BODY</label>
						<textarea id="journal-body" maxlength={MAX_BODY} bind:value={body} oninput={() => queueSave()}></textarea>
						<label class="share"><input type="checkbox" bind:checked={shared} oninput={() => queueSave(0)} disabled={!selected.campaign_id} /> SHARE WITH GM</label>
						{#if !selected.campaign_id}<p class="dim">This entry has no linked campaign.</p>{/if}
						<p class:failed={status.startsWith('SAVE FAILED')} role="status">{status}</p>
						<div class="editor-actions">
							{#if status.startsWith('SAVE FAILED')}<button type="button" onclick={() => flushSave()}>RETRY SAVE</button>{/if}
							{#if deleting}
								<button type="button" class="danger" onclick={remove} disabled={working}>CONFIRM DELETE</button>
								<button type="button" onclick={() => (deleting = false)}>CANCEL</button>
							{:else}<button type="button" class="danger" onclick={() => (deleting = true)}>DELETE ENTRY</button>{/if}
						</div>
					</section>
				{/if}
			</div>
			{#if gm.isGm && sharedEntries.length}
				<section class="gm-inbox" aria-label="Entries shared with you">
					<h2>SHARED WITH YOU · {campaign.name}</h2>
					{#each newestFirst(sharedEntries) as entry (entry.id)}
						<details><summary>{entry.title}</summary><p>{entry.body}</p></details>
					{/each}
				</section>
			{/if}
		{/if}
	{/if}
</div>

<style>
	.journal, .workspace, .list, .editor { min-width: 0; }
	.dim { color: var(--muted); }
	.error, .failed { color: var(--red-soft); }
	.sign-in { display: inline-flex; min-height: 44px; align-items: center; padding: 0 0.9rem; border: 1px solid var(--red-dim); }
	.toolbar, .editor-actions { display: flex; gap: 0.6rem; flex-wrap: wrap; align-items: center; margin: 1rem 0; }
	.toolbar label, .share { display: inline-flex; align-items: center; gap: 0.5rem; min-height: 44px; cursor: pointer; }
	input[type='checkbox'] { width: 20px; height: 20px; accent-color: var(--red); flex: none; }
	button { min-height: 44px; }
	h2 { font-size: 0.75rem; color: var(--label); border-bottom: 1px solid var(--frame-dim); padding-bottom: 0.6rem; }
	.workspace { display: grid; gap: 1.5rem; }
	.list { display: grid; align-content: start; gap: 0.4rem; }
	.list button { display: grid; gap: 0.2rem; width: 100%; text-align: left; overflow-wrap: anywhere; }
	.list button.active { border-color: var(--red); }
	.list small { color: var(--muted); font-size: 0.7rem; }
	.editor { display: grid; align-content: start; gap: 0.5rem; }
	.editor > label:not(.share) { color: var(--label); font-size: 0.75rem; }
	.editor > input, textarea { width: 100%; min-width: 0; }
	textarea { min-height: 18rem; resize: vertical; }
	.editor p { margin: 0.2rem 0; overflow-wrap: anywhere; }
	.danger { color: var(--red-soft); border-color: var(--red-dim); }
	.gm-inbox { margin-top: 2rem; }
	.gm-inbox summary { min-height: 44px; cursor: pointer; }
	.gm-inbox p { white-space: pre-wrap; overflow-wrap: anywhere; }
	@media (min-width: 700px) { .workspace { grid-template-columns: minmax(12rem, 1fr) minmax(0, 2fr); } }
</style>
