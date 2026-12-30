<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import Panel from '#lib/components/Panel.svelte';
	import type { Character } from '#lib/engine/types.ts';
	import { rulesets } from '#lib/rulesets/index.ts';
	import { characterFileName, exportCharacter, parseCharacterFile } from '#lib/storage/backup.ts';
	import {
		deleteCharacter,
		listCharacters,
		listDeviceOnlyIds,
		renameCharacter,
		importCharacter
	} from '#lib/storage/characters.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import CharacterPortrait from '#lib/components/CharacterPortrait.svelte';
	import { summarise, listMyCharacters } from '#lib/campaigns/party.ts';
	import { listCampaigns } from '#lib/campaigns/api.ts';
	import { gameDays } from '#lib/calendar/rent-clock.ts';
	import { latestOnly } from '#lib/lore/latest.ts';
	import { characterSync } from '#lib/sync/characters.svelte.ts';
	import { dueStatus, localToday, needsReminder, upkeepOf } from '#lib/rulesets/red/upkeep.ts';

	let characters = $state<Character[]>([]);
	let loading = $state(true);
	let renamingId = $state<string | null>(null);
	let draftName = $state('');
	let confirmingDeleteId = $state<string | null>(null);
	let importInput = $state<HTMLInputElement>();
	let importErrors = $state<string[]>([]);
	let pendingImport = $state<Character | null>(null);
	let importMessage = $state('');

	let deviceOnly = $state.raw(new Set<string>());
	let campaignLabels = $state<Record<string, string>>({});
	// Characters in a campaign with a game date pay rent on game time (#82).
	let gameToday = $state<Record<string, string>>({});
	const today = localToday();
	const latest = latestOnly();
	const summaries = $derived(new Map(characters.map(character => [character.id, summarise(character.id, character)])));
	let viewer: string | null | undefined;
	const statusText = {
		off: '',
		syncing: 'SYNCING…',
		synced: 'SYNCED TO YOUR ACCOUNT',
		offline: 'OFFLINE: changes will sync when you reconnect',
		error: "COULDN'T SYNC: changes are safe on this device"
	};

	onMount(() => {
		const visible = () => { if (document.visibilityState === 'visible') void loadCharacters(); };
		const online = () => void loadCharacters();
		window.addEventListener('online', online);
		document.addEventListener('visibilitychange', visible);
		return () => { latest.begin(); window.removeEventListener('online', online); document.removeEventListener('visibilitychange', visible); };
	});

	// Wait only for the session (no network), never for the online GM check.
	$effect(() => {
		const owner = gm.userId;
		const ready = gm.session;
		void characterSync.revision;
		void gm.login; // campaign labels wait for a confirmed login
		untrack(() => {
			if (!ready || viewer !== owner) {
				latest.begin();
				characters = [];
				campaignLabels = {};
				gameToday = {};
				loading = true;
			}
			viewer = owner;
			if (ready) void loadCharacters();
		});
	});

	async function loadCharacters() {
		const owner = gm.userId;
		if (!gm.session) return;
		const current = latest.begin();
		const [rows, localIds] = await Promise.all([listCharacters(), listDeviceOnlyIds()]);
		if (!current() || gm.userId !== owner) return;
		characters = rows;
		deviceOnly = localIds;
		loading = false;
		// Labels are only cleared when the account changes (in the effect above), so a
		// refresh on refocus/reconnect/sync doesn't blank them while it re-fetches.
		// Campaign placement lives in the owner's cloud rows, not in the backup
		// character data. Local cards never wait for this optional online summary.
		if (!owner || gm.login === 'checking') return;
		const [assigned, campaigns] = gm.login === 'confirmed'
			? await Promise.all([listMyCharacters(owner), listCampaigns(owner)])
			: [{ error: 'No connection.' }, []];
		if (!current() || gm.userId !== owner) return;
		if ('error' in assigned) {
			campaignLabels = Object.fromEntries(rows.filter(row => !localIds.has(row.id)).map(row => [row.id, 'Campaign unavailable']));
			return;
		}
		const placed = assigned.filter(row => row.campaignId);
		const days = await gameDays(owner, placed.map(row => row.campaignId!));
		if (!current() || gm.userId !== owner) return;
		gameToday = Object.fromEntries(placed.flatMap(row => {
			const day = days.get(row.campaignId!);
			return day ? [[row.id, day.today]] : [];
		}));
		const names = new Map(campaigns.map(campaign => [campaign.id, campaign.name]));
		campaignLabels = Object.fromEntries(assigned
			.filter(row => !localIds.has(row.id) && row.campaignId)
			.map(row => [row.id, names.get(row.campaignId!) ?? 'Linked campaign']));
	}

	function roleName(character: Character): string {
		const ruleset = rulesets.find((candidate) => candidate.id === character.rulesetId);
		const roleId = character.extra.role;

		if (typeof roleId !== 'string') return 'UNASSIGNED';
		return ruleset?.roles.find((role) => role.id === roleId)?.name ?? 'UNASSIGNED';
	}

	function beginRename(character: Character) {
		renamingId = character.id;
		draftName = character.name;
		confirmingDeleteId = null;
	}

	function cancelRename() {
		renamingId = null;
		draftName = '';
	}

	async function saveRename(id: string) {
		const name = draftName.trim();
		if (!name) return;

		await renameCharacter(id, name);
		cancelRename();
		await loadCharacters();
	}

	function renameKeydown(event: KeyboardEvent, id: string) {
		if (event.key === 'Enter') {
			event.preventDefault();
			void saveRename(id);
		}

		if (event.key === 'Escape') cancelRename();
	}

	async function confirmDelete(id: string) {
		await deleteCharacter(id);
		confirmingDeleteId = null;
		await loadCharacters();
	}

	function downloadCharacter(character: Character) {
		const blob = new Blob([exportCharacter(character)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = characterFileName(character);
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}

	async function handleImport(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		importErrors = [];
		importMessage = '';
		pendingImport = null;
		if (!file) return;

		try {
			const result = parseCharacterFile(await file.text());
			if (!result.ok) {
				importErrors = result.errors;
				return;
			}

			if (characters.some((character) => character.id === result.character.id)) {
				pendingImport = result.character;
			} else {
				await finishImport(result.character);
			}
		} catch {
			importErrors = ['The selected file could not be read.'];
		}
	}

	async function finishImport(character: Character) {
		await importCharacter(character);
		pendingImport = null;
		importMessage = `Imported ${character.name}.`;
		await loadCharacters();
	}

	function importAsCopy() {
		if (!pendingImport) return;
		void finishImport({ ...pendingImport, id: crypto.randomUUID(), name: `${pendingImport.name} (copy)` });
	}

	function replaceExisting() {
		if (pendingImport) void finishImport(pendingImport);
	}
</script>

<div class="roster-page wide-page">
<h1>CHARACTERS</h1>

<div class="roster-tools">
	<a href="/characters/new">+ NEW CHARACTER</a>
	<!-- Imports are new characters, so they need an account too (#140). -->
	{#if gm.userId}<button type="button" onclick={() => importInput?.click()}>IMPORT</button>{/if}
	<input
		class="file-input"
		type="file"
		accept=".json,application/json"
		bind:this={importInput}
		onchange={(event) => void handleImport(event)}
	/>
</div>

{#if importErrors.length > 0}
	<Panel title="IMPORT FAILED">
		<p class="error-intro">The character was not imported:</p>
		<ul class="errors">
			{#each importErrors as error (error)}<li>{error}</li>{/each}
		</ul>
	</Panel>
{/if}

{#if pendingImport}
	<Panel title="DUPLICATE CHARACTER">
		<p><span class="label">{pendingImport.name}</span> already exists in this roster.</p>
		<div class="actions choice-actions">
			<button type="button" onclick={replaceExisting}>REPLACE EXISTING</button>
			<button type="button" onclick={importAsCopy}>IMPORT AS COPY</button>
			<button type="button" onclick={() => (pendingImport = null)}>CANCEL</button>
		</div>
	</Panel>
{/if}

{#if importMessage}<p class="import-success" role="status">{importMessage}</p>{/if}

{#if gm.userId && characterSync.status !== 'off'}
	<p class="sync" role="status">{statusText[characterSync.status]}</p>
	{#if characterSync.pending && characterSync.status !== 'syncing' && characterSync.status !== 'synced'}
		<p class="pending">{characterSync.pending} {characterSync.pending === 1 ? 'CHANGE' : 'CHANGES'} WAITING TO UPLOAD. Don't clear this browser's data until they're synced.</p>
	{/if}
	{#if characterSync.adopted}
		<p class="dim">Moved {characterSync.adopted} {characterSync.adopted === 1 ? 'character' : 'characters'} from this device into your account.</p>
	{/if}
	{#if characterSync.message}<p class="dim">{characterSync.message}</p>{/if}
{:else if gm.session && !gm.userId}
	<div class="sign-in-note">
		{#if characters.length}
			<p class="unsaved">NOT BACKED UP: these characters are only on this device. Sign in and they move into your account.</p>
		{:else}
			<p class="dim">Sign in to make characters. They're kept in your account, on every device.</p>
		{/if}
		<a class="sign-in" href="/account">SIGN IN</a>
	</div>
{/if}

<Panel title="ROSTER">
	{#if loading}
		<p class="dim cursor">LOADING…</p>
	{:else if characters.length === 0}
		<p class="dim">No characters on file.</p>
	{:else}
		<div class="roster">
			{#each characters as character (character.id)}
				{@const summary = summaries.get(character.id)}
				<article class="character-row">
					<CharacterPortrait id={character.id} name={character.name} />
					<div class="identity">
						{#if renamingId === character.id}
							<label class="label" for={`rename-${character.id}`}>HANDLE</label>
							<input
								id={`rename-${character.id}`}
								bind:value={draftName}
								onkeydown={(event) => renameKeydown(event, character.id)}
							/>
						{:else}
							<h2>{character.name}</h2>
						{/if}
						<div class="summary">
							<span class="role">{roleName(character)}{summary ? ` ${summary.rank}` : ''}</span>
							<span class="hp">{#if summary && Number.isFinite(summary.hp) && Number.isFinite(summary.maxHp)}{summary.hp} / {summary.maxHp} HP{:else}HP —{/if}</span>
						</div>
						{#if !gm.userId && deviceOnly.has(character.id)}<p class="unsaved">NOT BACKED UP</p>{/if}
						{#if needsReminder(dueStatus(upkeepOf(character.extra), gameToday[character.id] ?? today))}<p class="unsaved">RENT DUE</p>{/if}
						{#if campaignLabels[character.id]}<p class="campaign">{campaignLabels[character.id]}</p>{/if}
					</div>

					<div class="actions">
						<a class="open" href={`/characters/${encodeURIComponent(character.id)}`}>OPEN</a>
						<!-- Managing a character is secondary to opening it, and kept apart from it (#101). -->
						<div class="manage">
							<button type="button" onclick={() => downloadCharacter(character)}>EXPORT</button>
							{#if renamingId === character.id}
								<button onclick={() => void saveRename(character.id)}>SAVE</button>
								<button onclick={cancelRename}>CANCEL</button>
							{:else if confirmingDeleteId === character.id}
								<span class="confirm">CONFIRM DELETE?</span>
								<button class="danger" onclick={() => void confirmDelete(character.id)}>YES</button>
								<button onclick={() => (confirmingDeleteId = null)}>NO</button>
							{:else}
								<button onclick={() => beginRename(character)}>RENAME</button>
								<button class="danger" onclick={() => (confirmingDeleteId = character.id)}>DELETE</button>
							{/if}
						</div>
					</div>
				</article>
			{/each}
		</div>
	{/if}
</Panel>

</div>

<style>
	.roster-page { max-width: 85rem; }
	.summary { display: flex; flex-wrap: wrap; gap: 0.35rem 1rem; margin-top: 0.35rem; font-size: 0.85rem; }
	.role { color: var(--label); }
	.hp { color: var(--value); font-variant-numeric: tabular-nums; }
	.identity .campaign { color: var(--muted); margin-top: 0.35rem; font-size: 0.8rem; overflow-wrap: anywhere; }
	.identity { min-width: 0; }
	.identity h2 { overflow-wrap: anywhere; font-size: 1.1rem; }
	.sync { color: var(--bright); }
	.pending { color: var(--label); }
	.unsaved { color: var(--red); font-family: var(--f-label); font-size: 0.75rem; letter-spacing: 0.08em; }
	.identity .unsaved { margin-top: 0.35rem; }
	.sign-in-note { margin: 0 0 1rem; }
	.sign-in-note p { margin: 0 0 0.5rem; }
	.sign-in { display: inline-flex; align-items: center; min-height: 44px; border: 1px solid var(--red-dim); padding: 0.4rem 0.8rem; font-family: var(--f-label); font-size: 0.65rem; letter-spacing: 0.1em; color: var(--bright); }

	.roster-tools { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0 0 1rem; }
	.roster-tools a, .open { display: inline-flex; align-items: center; min-height: 44px; border: 1px solid var(--red-dim); padding: 0.4rem 0.8rem; font-family: var(--f-label); font-size: 0.65rem; letter-spacing: 0.1em; }
	.roster-tools button { min-height: 44px; }
	.file-input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
	.error-intro { margin-top: 0; color: var(--red-soft); }
	.errors { margin: 0; padding-left: 1.25rem; color: var(--label); }
	.import-success { color: var(--bright); margin: 0 0 1rem; }
	.roster { display: grid; gap: 0.75rem; }
	/* Portrait | identity on top; the actions take a full-width row below (phones). */
	.character-row { border: 1px solid var(--frame-dim); padding: 0.75rem; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: 0.75rem; }
	.character-row > .actions { grid-column: 1 / -1; }
	.identity h2, .identity p { margin: 0; }
	.identity input { width: 100%; min-height: 44px; margin-top: 0.25rem; }
	.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-top: 0.75rem; }
	.actions button { min-height: 44px; }
	/* OPEN is the main action: filled. Export/rename/delete sit apart, quieter. */
	.open { background: var(--red); color: var(--ink-on-red); border-color: var(--red); justify-content: center; flex: 1 1 100%; }
	.open:hover, .open:focus-visible { color: var(--ink-on-red); box-shadow: 0 0 10px var(--red-glow); }
	.manage { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
	.manage button { font-size: 0.7rem; color: var(--label); }
	.confirm { color: var(--red-soft); font-size: 0.85rem; }
	.manage .danger, .danger { border-color: var(--red-dim); color: var(--red-soft); }
	.choice-actions { margin-top: 0.5rem; }

	@media (min-width: 1000px) {
		/* Portrait | identity | actions on one line. */
		.character-row { grid-template-columns: auto minmax(0, 1fr) minmax(0, 27rem); column-gap: 1.5rem; }
		.character-row > .actions { grid-column: auto; }
		.actions { justify-content: flex-end; flex-wrap: nowrap; margin-top: 0; }
		.open { flex: none; min-width: 5rem; }
		.manage { max-width: 21rem; }
	}
</style>
