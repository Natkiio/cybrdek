<script lang="ts">
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { createNpc, deleteNpc, listNpcs, saveNpc } from '#lib/npcs/api.ts';
	import { blankNpc, validateNpc, type NpcDraft, type NpcSheet } from '#lib/npcs/logic.ts';

	let sheets = $state<NpcSheet[]>([]);
	let selectedId = $state<string | null>(null);
	let draft = $state<NpcDraft>(blankNpc());
	let loading = $state(false);
	let busy = $state(false);
	let error = $state('');
	let status = $state('');
	let confirmDelete = $state(false);
	let generation = 0;
	const selected = $derived(sheets.find((sheet) => sheet.id === selectedId));
	const problem = $derived(validateNpc(draft));

	$effect(() => {
		const user = gm.userId;
		const allowed = gm.isGm;
		const ready = gm.ready;
		const mine = ++generation;
		sheets = [];
		selectedId = null;
		draft = blankNpc();
		error = '';
		loading = !!user && ready && allowed;
		if (user && ready && allowed) void listNpcs(user).then((found) => {
			if (mine === generation) sheets = found;
		}).catch((cause) => {
			if (mine === generation) error = message(cause);
		}).finally(() => { if (mine === generation) loading = false; });
		return () => { ++generation; };
	});

	function message(cause: unknown) { return cause instanceof Error ? cause.message : 'Something went wrong.'; }
	function choose(sheet: NpcSheet) {
		selectedId = sheet.id;
		draft = { name: sheet.name, role: sheet.role, notes: sheet.notes,
			ref: sheet.ref, hp: sheet.hp, spHead: sheet.spHead, spBody: sheet.spBody,
			weapons: sheet.weapons, skills: sheet.skills, campaign_id: sheet.campaign_id };
		status = '';
		confirmDelete = false;
	}
	function fresh() {
		selectedId = null;
		draft = blankNpc(campaign.id);
		status = '';
		confirmDelete = false;
	}
	async function persist() {
		if (busy || problem || !gm.userId) return;
		busy = true; error = ''; status = '';
		try {
			const saved = selectedId ? await saveNpc(gm.userId, selectedId, draft) : await createNpc(draft);
			sheets = [saved, ...sheets.filter((sheet) => sheet.id !== saved.id)];
			choose(saved);
			status = 'SAVED';
		} catch (cause) { error = message(cause); }
		finally { busy = false; }
	}
	async function duplicate() {
		if (!selected || busy || !gm.userId) return;
		busy = true; error = '';
		try {
			const copy = await createNpc({ ...draft, name: `${draft.name.slice(0, 53)} copy` });
			sheets = [copy, ...sheets]; choose(copy); status = 'DUPLICATED';
		} catch (cause) { error = message(cause); }
		finally { busy = false; }
	}
	async function remove() {
		if (!selectedId || !gm.userId || busy) return;
		busy = true; error = '';
		try {
			await deleteNpc(gm.userId, selectedId);
			sheets = sheets.filter((sheet) => sheet.id !== selectedId);
			fresh(); status = 'DELETED';
		} catch (cause) { error = message(cause); }
		finally { busy = false; }
	}
</script>

<svelte:head><title>MY NPCS // CYBRDEK</title></svelte:head>
<main class="npcs">
	<h1>MY NPCS</h1>
	{#if !gm.session || !gm.ready}<p>CHECKING SESSION…</p>
	{:else if !gm.userId}<p>Sign in to keep your NPC sheets with your account.</p><a href="/account">SIGN IN</a>
	{:else if !gm.isGm}<p>NPC quick sheets are available to the GM.</p>
	{:else}
		<p>Your own quick sheets for the fight. Only you can see them.</p>
		{#if error}<p role="alert" class="error">{error}</p>{/if}
		{#if status}<p role="status">{status}</p>{/if}
		<button type="button" onclick={fresh}>NEW NPC</button>
		<div class="workspace">
			<section aria-label="Saved NPCs">
				<h2>SAVED NPCS</h2>
				{#if loading}<p>LOADING…</p>{:else if !sheets.length}<p>No saved NPCs yet.</p>{/if}
				<div class="list">{#each sheets as sheet (sheet.id)}
					<button type="button" class:active={selectedId === sheet.id} onclick={() => choose(sheet)}>{sheet.name}</button>
				{/each}</div>
			</section>
			<section aria-label="NPC sheet">
				<h2>{selected ? 'EDIT NPC' : 'NEW NPC'}</h2>
				<form onsubmit={(event) => { event.preventDefault(); void persist(); }}>
					<label class="wide">NAME<input bind:value={draft.name} maxlength="60" required /></label>
					<label class="wide">ROLE<input bind:value={draft.role} maxlength="120" /></label>
					<label>REF<input type="number" min="0" max="20" bind:value={draft.ref} /></label>
					<label>HP<input type="number" min="1" max="200" bind:value={draft.hp} /></label>
					<label>SP HEAD<input type="number" min="0" max="30" bind:value={draft.spHead} /></label>
					<label>SP BODY<input type="number" min="0" max="30" bind:value={draft.spBody} /></label>
					<label class="wide">WEAPONS<textarea bind:value={draft.weapons} maxlength="1000" rows="3"></textarea></label>
					<label class="wide">SKILLS<textarea bind:value={draft.skills} maxlength="1000" rows="3"></textarea></label>
					<label class="wide">NOTES<textarea bind:value={draft.notes} maxlength="4000" rows="4"></textarea></label>
					<div class="actions wide">
						<button type="submit" disabled={busy || !!problem}>SAVE NPC</button>
						{#if selected}<button type="button" onclick={duplicate} disabled={busy || !!problem}>DUPLICATE</button>
							{#if confirmDelete}<button type="button" onclick={remove} disabled={busy}>CONFIRM DELETE</button>
							{:else}<button type="button" onclick={() => confirmDelete = true} disabled={busy}>DELETE</button>{/if}
						{/if}
					</div>
				</form>
				{#if problem && draft.name}<p class="error">{problem}</p>{/if}
			</section>
		</div>
	{/if}
</main>

<style>
	.npcs { max-width: 70rem; margin: 0 auto; padding: 1rem; min-width: 0; }
	.workspace { display: grid; gap: 1rem; margin-top: 1rem; }
	section { min-width: 0; }
	.list, .actions { display: flex; flex-wrap: wrap; gap: .5rem; }
	.list button.active { border-color: var(--bright); color: var(--bright); }
	form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem; }
	label { display: grid; gap: .3rem; min-width: 0; color: var(--label); font-family: var(--f-label); font-size: .75rem; }
	.wide { grid-column: 1 / -1; }
	input, textarea { width: 100%; min-width: 0; }
	button, input { min-height: 44px; }
	textarea { min-height: 80px; resize: vertical; }
	.error { color: var(--red); }
	@media (min-width: 700px) { .workspace { grid-template-columns: minmax(12rem, 1fr) minmax(0, 2fr); } }
</style>
