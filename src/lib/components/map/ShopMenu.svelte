<script lang="ts">
	// A shop pin's menu (#77 Night Market). Players see the stock and buy for one
	// of their characters; the GM opens or closes the shop and manages stock.
	// Every rule (visible pin, open shop, price, enough eb) is checked by the
	// database: this only asks it.
	import { listMyCharacters, type MyCharacter } from '#lib/campaigns/party.ts';
	import {
		addStock, buy, loadShop, PRESETS, removeStock, setShopOpen, stockItem, stockProblem, updateStock,
		type Preset, type StockLine
	} from '#lib/map/shop.ts';
	import type { ArmorLocation } from '#lib/rulesets/red/gear.ts';
	import { ebOf, localToday } from '#lib/rulesets/red/upkeep.ts';
	import { getCharacter } from '#lib/storage/characters.ts';
	import { characterSync, syncCharacters } from '#lib/sync/characters.svelte.ts';

	let { pinId, campaignId, isGm, userId }: { pinId: string; campaignId: string; isGm: boolean; userId: string | null } = $props();

	let open = $state(false);
	let stock = $state.raw<StockLine[]>([]);
	let loaded = $state(false);
	let message = $state('');
	let error = $state('');
	let busy = $state(false);
	let mine = $state.raw<MyCharacter[]>([]);
	let actingId = $state('');

	// GM: new stock line
	let preset = $state<Preset>('item');
	let name = $state('');
	let location = $state<ArmorLocation>('body');
	let price = $state<number | null>(null);
	let quantity = $state<number | null>(null);
	// GM: edits to existing lines, by id
	let edits = $state<Record<string, { price: number | null; quantity: number | null }>>({});
	let confirmingRemove = $state<string | null>(null);

	async function load() {
		const result = await loadShop(pinId);
		if (result.ok) {
			open = result.value.open;
			stock = result.value.stock;
			edits = Object.fromEntries(stock.map((s) => [s.id, { price: s.price, quantity: s.quantity }]));
			error = '';
		} else error = result.error;
		loaded = true;
	}

	$effect(() => {
		void pinId;
		loaded = false;
		message = '';
		void load();
	});

	$effect(() => {
		const user = userId;
		mine = [];
		actingId = '';
		if (!user || isGm) return;
		void listMyCharacters(user).then((list) => {
			if ('error' in list) return;
			mine = list.filter((c) => c.campaignId === campaignId);
			actingId = mine[0]?.id ?? '';
		});
	});

	async function run(work: () => Promise<string | null>, success = '') {
		if (busy) return;
		busy = true;
		message = '';
		error = '';
		try {
			const problem = await work();
			if (problem) error = problem;
			else if (success) message = success;
		} finally {
			busy = false;
			await load();
		}
	}

	function purchase(line: StockLine) {
		void run(async () => {
			if (!actingId) return 'Put one of your characters in this campaign first.';
			// The server changes the sheet in the cloud, so this device's copy must be up there first.
			await syncCharacters();
			if (characterSync.pending > 0) return 'Your sheet has changes still uploading. Try again when it says SYNCED.';
			const result = await buy(line.id, actingId, localToday());
			if (!result.ok) return result.error;
			await syncCharacters(); // bring the new cash and gear down
			const sheet = await getCharacter(actingId);
			message = sheet ? `Bought ${line.name}. ${sheet.name} has ${ebOf(sheet.extra).toLocaleString('en')} eb left.` : `Bought ${line.name}.`;
			return null;
		}, '');
	}

	function toggleOpen() {
		const next = !open;
		void run(() => setShopOpen(pinId, next), next ? 'The shop is OPEN.' : 'The shop is CLOSED.');
	}

	function add(event: SubmitEvent) {
		event.preventDefault();
		void run(async () => {
			const item = stockItem(preset, name, location);
			if (!item) return 'Give it a name (up to 80 characters).';
			const problem = stockProblem(price, quantity);
			if (problem) return problem;
			const failed = await addStock(campaignId, pinId, item, price!, quantity);
			if (!failed) {
				name = '';
				price = null;
				quantity = null;
			}
			return failed;
		}, 'Added to the stock.');
	}

	function save(line: StockLine) {
		const edit = edits[line.id];
		void run(async () => stockProblem(edit.price, edit.quantity) ?? updateStock(line.id, edit.price!, edit.quantity), `${line.name} saved.`);
	}

	function remove(line: StockLine) {
		confirmingRemove = null;
		void run(() => removeStock(line.id), `${line.name} removed.`);
	}

	const left = (line: StockLine) => (line.quantity === null ? '' : line.quantity === 0 ? 'SOLD OUT' : `${line.quantity} LEFT`);
	const isArmor = $derived(preset.startsWith('armor:'));
</script>

<div class="shop">
	<p class="sign" class:open>{open ? 'OPEN' : 'CLOSED'}</p>
	{#if isGm}
		<button type="button" class="switch" aria-pressed={open} disabled={busy || !loaded} onclick={toggleOpen}>
			{open ? 'CLOSE THE SHOP' : 'OPEN THE SHOP'}
		</button>
	{:else if !open && loaded}
		<p class="dim">Come back when the GM opens it.</p>
	{/if}

	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if message}<p class="message" role="status">{message}</p>{/if}

	{#if !isGm && mine.length > 1}
		<label class="field">BUYING AS
			<select bind:value={actingId} disabled={busy}>
				{#each mine as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
			</select>
		</label>
	{:else if !isGm && loaded && userId && !mine.length}
		<p class="dim">To buy, put one of your characters in this campaign on <a href="/campaigns">Campaign HQ</a>.</p>
	{/if}

	{#if loaded && !stock.length}<p class="dim">{isGm ? 'No stock yet. Add some below.' : 'Nothing for sale.'}</p>{/if}
	<ul class="stock">
		{#each stock as line (line.id)}
			<li>
				<div class="line">
					<span class="name">{line.name}</span>
					<span class="price">{line.price.toLocaleString('en')} eb</span>
					{#if left(line)}<span class="left">{left(line)}</span>{/if}
				</div>
				{#if isGm && edits[line.id]}
					<div class="row">
						<label class="field">PRICE<input type="number" min="0" step="1" inputmode="numeric" aria-label="Price of {line.name}" bind:value={edits[line.id].price} disabled={busy} /></label>
						<label class="field">QTY<input type="number" min="0" step="1" inputmode="numeric" aria-label="Quantity of {line.name}" placeholder="∞" bind:value={edits[line.id].quantity} disabled={busy} /></label>
						<button type="button" disabled={busy} onclick={() => save(line)}>SAVE</button>
						{#if confirmingRemove === line.id}
							<button type="button" class="danger" disabled={busy} onclick={() => remove(line)}>YES, REMOVE</button>
							<button type="button" disabled={busy} onclick={() => (confirmingRemove = null)}>KEEP</button>
						{:else}
							<button type="button" disabled={busy} aria-label="Remove {line.name}" onclick={() => (confirmingRemove = line.id)}>REMOVE</button>
						{/if}
					</div>
				{:else if !isGm && mine.length}
					<button type="button" class="buy" disabled={busy || !open || line.quantity === 0} aria-label="Buy {line.name}" onclick={() => purchase(line)}>
						{!open ? 'CLOSED' : line.quantity === 0 ? 'SOLD OUT' : 'BUY'}
					</button>
				{/if}
			</li>
		{/each}
	</ul>

	{#if isGm}
		<form class="add" onsubmit={add}>
			<p class="kicker">ADD STOCK</p>
			<label class="field">STARTS FROM
				<select bind:value={preset} disabled={busy}>
					{#each PRESETS as group (group.group)}
						<optgroup label={group.group}>
							{#each group.options as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
						</optgroup>
					{/each}
				</select>
			</label>
			<label class="field">NAME
				<input maxlength="80" placeholder={preset === 'item' ? 'e.g. Medtech bag' : 'blank: the type’s name'} bind:value={name} disabled={busy} />
			</label>
			{#if isArmor}
				<label class="field">COVERS
					<select bind:value={location} disabled={busy}>
						<option value="body">Body</option>
						<option value="head">Head</option>
					</select>
				</label>
			{/if}
			<div class="row">
				<label class="field">PRICE (eb)<input type="number" min="0" step="1" inputmode="numeric" bind:value={price} disabled={busy} required /></label>
				<label class="field">QUANTITY<input type="number" min="0" step="1" inputmode="numeric" placeholder="∞" bind:value={quantity} disabled={busy} /></label>
			</div>
			<button type="submit" disabled={busy}>ADD STOCK</button>
		</form>
	{/if}
</div>

<style>
	.shop { display: grid; gap: 0.6rem; }
	.sign { margin: 0; font-family: var(--f-label); font-size: 0.8rem; letter-spacing: 0.2em; color: var(--muted); }
	.sign.open { color: var(--red); text-shadow: 0 0 8px var(--red-glow); }
	.switch[aria-pressed='true'] { border-color: var(--red); }
	.dim { margin: 0; color: var(--muted); font-size: 0.85rem; }
	.error { margin: 0; color: var(--red-soft); }
	.message { margin: 0; color: var(--bright); border-left: 2px solid var(--red); padding-left: 0.6rem; }
	.field { display: grid; gap: 0.3rem; flex: 1 1 7rem; font-family: var(--f-label); font-size: 0.6rem; letter-spacing: 0.1em; color: var(--label); }
	.stock { list-style: none; margin: 0; padding: 0; }
	.stock li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.5rem 0; border-bottom: 1px solid var(--frame-dim); }
	.line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 0.6rem; min-width: 0; }
	.name { color: var(--bright); overflow-wrap: anywhere; }
	.price { color: var(--value); font-family: var(--f-text); font-weight: 600; }
	.left { color: var(--muted); font-size: 0.7rem; letter-spacing: 0.08em; }
	.row { display: flex; flex-wrap: wrap; align-items: end; gap: 0.5rem; width: 100%; }
	.row .field { flex: 1 1 5rem; }
	.row input { flex: 1 1 5rem; min-width: 0; }
	.add { display: grid; gap: 0.5rem; padding-top: 0.5rem; }
	.kicker { margin: 0; font-family: var(--f-label); font-size: 0.65rem; letter-spacing: 0.14em; color: var(--label); }
	input, select, button { min-height: 44px; }
	.danger { border-color: var(--red); color: var(--red-soft); }
</style>
