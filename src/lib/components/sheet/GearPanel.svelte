<script lang="ts">
	import { equipArmor } from '#lib/rulesets/red/armor.ts';
	import Panel from '#lib/components/Panel.svelte';
	import GearEditor from '#lib/components/sheet/GearEditor.svelte';
	import {
		ARMOR_TYPES,
		armorFromType,
		WEAPON_TYPES,
		weaponFromType,
		wornSp,
		type GearItem,
		type GearKind
	} from '#lib/rulesets/red/gear.ts';
	import { skills } from '#lib/rulesets/red/skills.ts';

	let {
		gear,
		kinds = ['weapon', 'armor', 'item'],
		title = 'GEAR',
		attackBase,
		onchange,
		onattack,
		ondamage
	}: {
		gear: GearItem[];
		kinds?: GearKind[]; // which kinds this panel shows; edits still cover all gear
		title?: string;
		attackBase: (skillId: string) => number; // STAT + skill + wound penalty
		onchange: (gear: GearItem[]) => void;
		onattack: (item: GearItem) => void;
		ondamage: (item: GearItem) => void;
	} = $props();

	// What's open: a new item being added, or an existing one being edited.
	let editing = $state<{ item: GearItem; isNew: boolean } | null>(null);
	let confirmingRemove = $state<string | null>(null);

	const sp = $derived(wornSp(gear));
	const groups = $derived(
		(['weapon', 'armor', 'item'] as GearKind[])
			.filter((kind) => kinds.includes(kind))
			.map((kind) => ({ kind, items: gear.filter((g) => g.kind === kind) }))
			.filter((g) => g.items.length > 0)
	);
	const LABELS: Record<GearKind, string> = { weapon: 'WEAPONS', armor: 'ARMOR', item: 'GEAR' };

	function add(kind: GearKind) {
		const id = crypto.randomUUID();
		const item: GearItem =
			kind === 'weapon'
				? weaponFromType(WEAPON_TYPES.find((t) => t.id === 'heavy-pistol')!, id)
				: kind === 'armor'
					? armorFromType(ARMOR_TYPES.find((t) => t.id === 'light-armorjack')!, id, 'body')
					: { id, kind: 'item', name: '', quantity: 1 };
		editing = { item, isNew: true };
	}

	function save(item: GearItem) {
		// The gear editor snapshots metadata when opened. Loadouts can change in
		// the deck panel meanwhile, so retain the current configuration on save.
		const current = editing?.isNew ? undefined : gear.find((g) => g.id === item.id);
		if (current?.cyberdeck) item = { ...item, quantity: 1, cyberdeck: current.cyberdeck };
		const next = editing?.isNew ? [...gear, item] : gear.map((g) => (g.id === item.id ? item : g));
		onchange(item.kind === 'armor' ? equipArmor(next, item.id, item.equipped !== false) : next);
		editing = null;
	}

	function patch(id: string, changes: Partial<GearItem>) {
		onchange(gear.map((g) => (g.id === id ? { ...g, ...changes } : g)));
	}

	function remove(id: string) {
		onchange(gear.filter((g) => g.id !== id));
		confirmingRemove = null;
	}

	function attack(item: GearItem) {
		onattack(item);
		if (item.magazine !== undefined) patch(item.id, { ammo: Math.max(0, (item.ammo ?? 0) - 1) });
	}

	const skillName = (id?: string) => skills.find((s) => s.id === id)?.name ?? '—';
</script>

<Panel {title}>
	{#if kinds.includes('armor')}
		<div class="summary">
			<span>SP HEAD <strong>{sp.head}</strong></span>
			<span>SP BODY <strong>{sp.body}</strong></span>
		</div>
	{/if}

	{#if groups.length === 0 && !editing}
		<p class="dim">
			{kinds.length === 1 && kinds[0] === 'weapon' ? 'No weapons. Add one to roll attacks and damage.' : 'Nothing on you, choom.'}
		</p>
	{/if}

	{#each groups as group (group.kind)}
		{#if groups.length > 1 || kinds.length > 1}<h3>{LABELS[group.kind]}</h3>{/if}
		<ul class="items">
			{#each group.items as item (item.id)}
				<li>
					{#if editing && !editing.isNew && editing.item.id === item.id}
						<GearEditor item={editing.item} onsave={save} oncancel={() => (editing = null)} />
					{:else}
						<div class="row">
							<div class="info">
								<span class="name">{item.name}</span>
								<span class="dim small">
									{#if item.kind === 'weapon'}
										{skillName(item.skill)} · {item.damage} · ROF {item.rof}
									{:else if item.kind === 'armor'}
										{item.location === 'both' ? 'Head + body' : item.location === 'head' ? 'Head' : 'Body'} · Max SP {item.sp} · {item.equipped === false ? 'carried' : 'worn'}{item.penalty
											? ` · ${item.penalty} REF/DEX/MOVE`
											: ''}
									{:else}
										×{item.quantity ?? 1}
									{/if}
									{#if item.notes}· {item.notes}{/if}
								</span>
							</div>

							{#if item.kind === 'weapon'}
								<div class="weapon-actions">
									<button
										type="button"
										class="attack"
										disabled={item.magazine !== undefined && (item.ammo ?? 0) === 0}
										onclick={() => attack(item)}
									>
										ATTACK <span class="base">{attackBase(item.skill ?? '')}</span>
									</button>
									<button type="button" class="damage" onclick={() => ondamage(item)}>DMG {item.damage}</button>
									{#if item.magazine !== undefined}
										<span class="ammo" class:empty={(item.ammo ?? 0) === 0}>{item.ammo ?? 0}/{item.magazine}</span>
										<button
											type="button"
											disabled={item.ammo === item.magazine}
											onclick={() => patch(item.id, { ammo: item.magazine })}>RELOAD</button
										>
									{/if}
								</div>
							{:else if item.kind === 'item' && !item.cyberdeck}
								<div class="qty">
									<button
										type="button"
										aria-label="One fewer {item.name}"
										disabled={(item.quantity ?? 1) <= 0}
										onclick={() => patch(item.id, { quantity: (item.quantity ?? 1) - 1 })}>−</button
									>
									<button
										type="button"
										aria-label="One more {item.name}"
										onclick={() => patch(item.id, { quantity: (item.quantity ?? 1) + 1 })}>+</button
									>
								</div>
							{/if}

							<!-- Editing and removing sit on their own quiet line, apart from play (#101). -->
							<div class="manage">
								{#if confirmingRemove === item.id}
									<span class="warn">REMOVE?</span>
									<button type="button" class="damage" onclick={() => remove(item.id)}>YES</button>
									<button type="button" onclick={() => (confirmingRemove = null)}>NO</button>
								{:else}
									<button type="button" onclick={() => (editing = { item, isNew: false })}>EDIT</button>
									<button type="button" onclick={() => (confirmingRemove = item.id)}>REMOVE</button>
								{/if}
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/each}

	{#if editing?.isNew}
		<GearEditor item={editing.item} onsave={save} oncancel={() => (editing = null)} />
	{:else}
		<div class="add">
			{#if kinds.includes('weapon')}<button type="button" onclick={() => add('weapon')}>+ WEAPON</button>{/if}
			{#if kinds.includes('armor')}<button type="button" onclick={() => add('armor')}>+ ARMOR</button>{/if}
			{#if kinds.includes('item')}<button type="button" onclick={() => add('item')}>+ ITEM</button>{/if}
		</div>
	{/if}
</Panel>

<style>
	.dim {
		color: var(--muted);
	}

	.small {
		font-size: 0.8rem;
	}

	.summary {
		display: flex;
		gap: 1rem;
		font-family: var(--f-label);
		font-size: 0.6rem;
		letter-spacing: 0.12em;
		color: var(--muted);
		margin-bottom: 0.5rem;
	}

	.summary strong {
		font-family: var(--f-mono);
		font-size: 1.2rem;
		color: var(--bright);
		margin-left: 0.3rem;
	}

	h3 {
		margin: 0.9rem 0 0.3rem;
		font-family: var(--f-label);
		font-size: 0.6rem;
		letter-spacing: 0.14em;
		color: var(--muted);
	}

	.items {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--bg-3);
	}

	.info {
		display: flex;
		flex-direction: column;
		flex: 1 1 12rem;
		min-width: 0;
	}

	.name {
		color: var(--value);
	}

	/* Play actions get the room; ATTACK and DMG share the width on a phone. */
	.weapon-actions {
		flex: 1 1 100%;
	}

	.weapon-actions .attack,
	.weapon-actions .damage {
		flex: 1 1 8rem;
	}

	/* EDIT and REMOVE: their own line, right-aligned, smaller and quieter. */
	.manage {
		flex: 1 1 100%;
		justify-content: flex-end;
		padding-top: 0.35rem;
		border-top: 1px dashed var(--bg-3);
	}

	.manage button {
		font-size: 0.7rem;
		color: var(--label);
		background: transparent;
	}

	.weapon-actions,
	.qty,
	.manage,
	.add {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
	}

	button {
		min-height: 44px;
		padding: 0 0.7rem;
	}

	.qty button {
		min-width: 44px;
	}

	.attack {
		color: var(--ink-on-red);
		background: var(--red);
		border-color: var(--red);
	}

	.base {
		margin-left: 0.3rem;
		font-size: 1.05rem;
	}

	.attack:disabled {
		background: var(--bg-2);
		color: var(--muted);
		border-color: var(--frame-dim);
	}

	.damage {
		color: var(--red-soft);
		border-color: var(--red-dim);
	}

	.ammo {
		min-width: 4ch;
		text-align: center;
		color: var(--value);
	}

	.ammo.empty {
		color: var(--red);
	}

	.warn {
		color: var(--red-soft);
	}

	.add {
		margin-top: 0.75rem;
	}
</style>
