<script lang="ts">
	// The party stash (#76): shared eb and items, and a ledger of who moved what.
	// The database changes the stash; this page then changes the acting
	// character's sheet on this device to match.
	import Panel from '#lib/components/Panel.svelte';
	import StashItemRow from '#lib/components/campaigns/StashItemRow.svelte';
	import { myRole } from '#lib/campaigns/api.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { listMyCharacters, type MyCharacter } from '#lib/campaigns/party.ts';
	import {
		correctEb, describe, loadStash, moveEb, putItem, removeItem, takeItem, watchStash, type Stash
	} from '#lib/campaigns/stash.ts';
	import type { Character } from '#lib/engine/types.ts';
	import { gearOf } from '#lib/rulesets/red/gear.ts';
	import { ebFromStash, ebToStash, readStashItem, stashProblem, withGear, withoutGear } from '#lib/rulesets/red/stash.ts';
	import { ebOf, localToday } from '#lib/rulesets/red/upkeep.ts';
	import { getCharacter, saveCharacter } from '#lib/storage/characters.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let stash = $state.raw<Stash | null>(null);
	let role = $state<'gm' | 'player' | null | 'unknown'>('unknown');
	let mine = $state.raw<MyCharacter[]>([]);
	let actingId = $state('');
	let acting = $state.raw<Character | null>(null); // this device's copy of the acting character
	let loadError = $state('');
	let message = $state('');
	let busy = $state(false);

	let amount = $state<number | null>(null);
	let note = $state('');
	let gearId = $state('');
	let lootName = $state('');
	let lootQty = $state<number | null>(1);
	let correctTo = $state<number | null>(null);
	let correctWhy = $state('');

	const isGm = $derived(role === 'gm');
	const stashable = $derived(acting ? gearOf(acting.extra).filter((g) => !stashProblem(g)) : []);

	// Only the newest load may change what's shown.
	let request = 0;
	async function refresh(campaignId: string) {
		const current = ++request;
		const result = await loadStash(campaignId);
		if (current !== request) return;
		if (result.ok) {
			stash = result.value;
			loadError = '';
		} else loadError = result.error;
	}

	// Again when the account or campaign changes. Returning a function from
	// $effect is its cleanup: it stops the live subscription.
	$effect(() => {
		const campaignId = campaign.id;
		const userId = gm.userId;
		stash = null;
		role = 'unknown';
		mine = [];
		actingId = '';
		if (!userId) return;
		void myRole(campaignId, userId).then((r) => (role = r));
		void listMyCharacters(userId).then((list) => {
			if ('error' in list) return;
			mine = list.filter((c) => c.campaignId === campaignId);
			actingId = mine[0]?.id ?? '';
		});
		return watchStash(campaignId, () => void refresh(campaignId));
	});

	// The acting character's sheet, read from this device.
	$effect(() => {
		const id = actingId;
		acting = null;
		gearId = '';
		if (id) void getCharacter(id).then((c) => { if (actingId === id) acting = c ?? null; });
	});

	/** Run one move: busy while it runs, then refetch. */
	async function run(work: () => Promise<string>) {
		if (busy) return;
		busy = true;
		message = '';
		try {
			message = await work();
		} catch (e) {
			message = e instanceof Error ? e.message : 'That did not work.';
		} finally {
			busy = false;
			void refresh(campaign.id);
		}
	}

	async function save(next: Character, done: string, failed: string): Promise<string> {
		try {
			await saveCharacter(next);
			acting = next;
			return done;
		} catch {
			return failed;
		}
	}

	const needCharacter = 'Pick which of your characters is acting.';
	const notHere = 'Open this character on this device first, so its sheet can change.';

	function ebMove(sign: 1 | -1) {
		void run(async () => {
			if (!acting) return actingId ? notHere : needCharacter;
			const n = amount ?? 0;
			const sheet = sign > 0 ? ebToStash(acting, n, localToday()) : ebFromStash(acting, n, localToday());
			if (!sheet.ok) return sheet.reason;
			const result = await moveEb(campaign.id, sign * n, acting.name, note);
			if (!result.ok) return result.error;
			amount = null;
			note = '';
			return save(sheet.character, sign > 0 ? `Put ${n} eb in the stash.` : `Took ${n} eb.`,
				`The stash changed by ${sign * n} eb, but the sheet could not save. Change its cash by hand.`);
		});
	}

	function putIn() {
		void run(async () => {
			if (!acting) return actingId ? notHere : needCharacter;
			const item = gearOf(acting.extra).find((g) => g.id === gearId);
			if (!item) return 'Pick an item from the sheet.';
			const problem = stashProblem(item);
			if (problem) return problem;
			const sheet = withoutGear(acting, item.id);
			if (!sheet.ok) return sheet.reason;
			const { id: _id, ...stored } = item;
			const result = await putItem(campaign.id, stored, acting.name);
			if (!result.ok) return result.error;
			gearId = '';
			return save(sheet.character, `${item.name} is in the stash.`,
				`${item.name} is in the stash, but the sheet could not save. Remove it from the sheet by hand.`);
		});
	}

	function take(stashItemId: string, name: string) {
		void run(async () => {
			if (!acting) return actingId ? notHere : needCharacter;
			const result = await takeItem(campaign.id, stashItemId, acting.name);
			if (!result.ok) return result.error;
			const item = readStashItem(result.value, crypto.randomUUID());
			if (!item) return `${name} was damaged in the stash and could not be added. Ask the GM to re-add it.`;
			return save(withGear(acting, item), `${name} added to ${acting.name}'s gear.`,
				`You took ${name}, but the sheet could not save. Add it to the sheet by hand.`);
		});
	}

	function addLoot(event: SubmitEvent) {
		event.preventDefault();
		void run(async () => {
			const qty = lootQty ?? 1;
			if (!Number.isInteger(qty) || qty < 1) return 'Quantity must be a whole number, 1 or more.';
			const result = await putItem(campaign.id, { kind: 'item', name: lootName.trim(), quantity: qty }, null);
			if (!result.ok) return result.error;
			const done = `${lootName.trim()} added to the stash.`;
			lootName = '';
			lootQty = 1;
			return done;
		});
	}

	function remove(stashItemId: string, name: string) {
		void run(async () => {
			const result = await removeItem(campaign.id, stashItemId, '');
			return result.ok ? `${name} removed.` : result.error;
		});
	}

	function correct(event: SubmitEvent) {
		event.preventDefault();
		void run(async () => {
			const result = await correctEb(campaign.id, correctTo ?? -1, correctWhy);
			if (!result.ok) return result.error;
			correctTo = null;
			correctWhy = '';
			return `The stash now holds ${result.value} eb.`;
		});
	}

	const time = (at: string) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>

<svelte:head><title>PARTY STASH // CYBRDEK</title></svelte:head>

<h1>PARTY STASH</h1>
<p class="dim">{campaign.name} · <a href="/campaigns">CAMPAIGN HQ</a></p>

{#if !gm.session}
	<p class="dim">Checking who's signed in…</p>
{:else if !gm.userId}
	<p><a href="/account">Sign in</a> to see your party's stash.</p>
{:else if role === null}
	<p>You're not in this campaign. Join with an invite link to use its stash.</p>
{:else}
	{#if loadError}<p class="error" role="alert">{loadError}</p>{/if}
	{#if message}<p class="message" role="status">{message}</p>{/if}

	{#if !isGm || mine.length}
		<Panel title="ACTING AS">
			{#if mine.length}
				<label class="field">CHARACTER
					<select bind:value={actingId} disabled={busy}>
						{#each mine as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
					</select>
				</label>
				{#if acting}<p class="dim">{ebOf(acting.extra).toLocaleString('en')} eb on hand.</p>
				{:else if actingId}<p class="dim">{notHere}</p>{/if}
			{:else}
				<p class="dim">To move eb and items, put one of your characters in this campaign on <a href="/campaigns">Campaign HQ</a>.</p>
			{/if}
		</Panel>
	{/if}

	<Panel title="STASH eb">
		<p class="pot"><span class="value">{stash ? stash.eb.toLocaleString('en') : '—'}</span> eb</p>
		{#if acting}
			<div class="row">
				<input type="number" min="1" step="1" inputmode="numeric" aria-label="Amount of eb" placeholder="eb" bind:value={amount} disabled={busy} />
				<input type="text" maxlength="120" aria-label="Note (optional)" placeholder="note (optional)" bind:value={note} disabled={busy} />
			</div>
			<div class="row">
				<button type="button" disabled={busy || !amount} onclick={() => ebMove(1)}>PUT IN</button>
				<button type="button" disabled={busy || !amount} onclick={() => ebMove(-1)}>TAKE</button>
			</div>
		{/if}
		{#if isGm}
			<details>
				<summary>CORRECT eb (GM)</summary>
				<form class="row" onsubmit={correct}>
					<input type="number" min="0" step="1" inputmode="numeric" aria-label="Correct stash to" placeholder="new total" bind:value={correctTo} disabled={busy} required />
					<input type="text" maxlength="120" aria-label="Reason" placeholder="reason (required)" bind:value={correctWhy} disabled={busy} required />
					<button type="submit" disabled={busy}>SET</button>
				</form>
			</details>
		{/if}
	</Panel>

	<Panel title="STASH ITEMS">
		{#if stash && !stash.items.length}<p class="dim">Nothing in the stash yet.</p>{/if}
		<ul class="items">
			{#each stash?.items ?? [] as entry (entry.id)}
				<StashItemRow {entry} canTake={!!acting} canRemove={isGm} {busy}
					ontake={() => take(entry.id, entry.name)} onremove={() => remove(entry.id, entry.name)} />
			{/each}
		</ul>

		{#if acting}
			<div class="row">
				<select aria-label="Item from the sheet" bind:value={gearId} disabled={busy || !stashable.length}>
					<option value="">{stashable.length ? 'Pick an item from the sheet…' : 'No items on the sheet'}</option>
					{#each stashable as g (g.id)}<option value={g.id}>{g.name}{g.quantity && g.quantity > 1 ? ` ×${g.quantity}` : ''}</option>{/each}
				</select>
				<button type="button" disabled={busy || !gearId} onclick={putIn}>PUT IN</button>
			</div>
		{/if}

		<form class="row" onsubmit={addLoot}>
			<input type="text" maxlength="80" aria-label="Loot name" placeholder="loot, e.g. Corp ID card" bind:value={lootName} disabled={busy} required />
			<input class="qty" type="number" min="1" step="1" inputmode="numeric" aria-label="Quantity" bind:value={lootQty} disabled={busy} />
			<button type="submit" disabled={busy || !lootName.trim()}>ADD LOOT</button>
		</form>
	</Panel>

	<Panel title="LEDGER">
		{#if stash && !stash.ledger.length}<p class="dim">No moves yet.</p>{/if}
		<ol class="ledger">
			{#each stash?.ledger ?? [] as line (line.id)}
				<li>
					<span class="when">{time(line.createdAt)}</span>
					<span class="who">{line.actorName}{line.characterName ? ` (${line.characterName})` : ''}</span>
					<span class="what">{describe(line)}</span>
					{#if line.note}<span class="note">“{line.note}”</span>{/if}
				</li>
			{/each}
		</ol>
	</Panel>
{/if}

<style>
	.dim { color: var(--muted); font-size: 0.85rem; }
	.error { color: var(--red-soft); }
	.message { color: var(--bright); border-left: 2px solid var(--red); padding-left: 0.6rem; }
	.field { display: grid; gap: 0.35rem; font-family: var(--f-label); font-size: 0.65rem; letter-spacing: 0.1em; color: var(--label); }
	.pot { margin: 0.25rem 0 0.75rem; color: var(--muted); }
	.pot .value { font-size: 2rem; color: var(--bright); }
	.row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.5rem 0; }
	.row > input, .row > select { flex: 1 1 9rem; min-width: 0; }
	.row > .qty { flex: 0 0 5rem; }
	input, select, button { min-height: 44px; }
	select { max-width: 100%; }
	summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; color: var(--label); font-size: 0.85rem; }
	.items, .ledger { list-style: none; margin: 0 0 0.75rem; padding: 0; }
	.ledger li { display: flex; flex-wrap: wrap; gap: 0 0.6rem; padding: 0.4rem 0; border-bottom: 1px solid var(--frame-dim); font-size: 0.85rem; }
	.when { color: var(--muted); }
	.who { color: var(--label); }
	.what { color: var(--bright); }
	.note { color: var(--muted); overflow-wrap: anywhere; }
</style>
