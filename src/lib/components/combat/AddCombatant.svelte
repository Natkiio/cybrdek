<script lang="ts">
	import { campaignPath } from '#lib/campaigns/paths.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import Panel from '#lib/components/Panel.svelte';
	import type { Character } from '#lib/engine/types.ts';
	import type { NpcInput } from '#lib/combat/encounter.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { listNpcs } from '#lib/npcs/api.ts';
	import { combatInput, type NpcSheet } from '#lib/npcs/logic.ts';

	let {
		characters,
		alreadyIn,
		onaddnpc,
		onaddpc
	}: {
		characters: readonly Character[]; // saved on this device
		alreadyIn: ReadonlySet<string>; // character ids already in the fight
		onaddnpc: (input: NpcInput, count: number) => void;
		onaddpc: (character: Character) => void;
	} = $props();

	let name = $state('');
	let ref = $state<number | null>(6);
	let hp = $state<number | null>(30);
	let spHead = $state<number | null>(0);
	let spBody = $state<number | null>(0);
	let count = $state<number | null>(1);
	let saved = $state<NpcSheet[]>([]);
	let selectedNpc = $state('');
	let savedCount = $state<number | null>(1);
	let savedError = $state('');
	$effect(() => {
		const user = gm.userId;
		const allowed = gm.isGm;
		saved = [];
		if (!user || !allowed) return;
		let stale = false;
		void listNpcs(user).then((found) => { if (!stale) saved = found; })
			.catch(() => { if (!stale) savedError = 'Could not load saved NPCs.'; });
		return () => { stale = true; };
	});
	function addSaved() {
		const sheet = saved.find((npc) => npc.id === selectedNpc);
		if (sheet && whole(savedCount, 1, 20)) onaddnpc(combatInput(sheet), savedCount!);
	}

	const whole = (n: number | null, min: number, max: number) =>
		n !== null && Number.isInteger(n) && n >= min && n <= max;
	const valid = $derived(
		name.trim().length > 0 && whole(ref, 0, 20) && whole(hp, 1, 200) && whole(spHead, 0, 30) && whole(spBody, 0, 30) && whole(count, 1, 20)
	);

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!valid) return;
		onaddnpc({ name, ref: ref!, hp: hp!, spHead: spHead!, spBody: spBody! }, count!);
		name = '';
		count = 1;
	}

	const available = $derived(characters.filter((c) => !alreadyIn.has(c.id)));
</script>

<Panel title="ADD TO THE FIGHT">
	{#if gm.userId && gm.isGm}
		<div class="saved">
			<h3>FROM MY NPCS</h3>
			{#if savedError}<p role="alert">{savedError}</p>{/if}
			{#if saved.length}
				<label class="wide"><span>SAVED NPC</span><select bind:value={selectedNpc}><option value="">CHOOSE NPC</option>{#each saved as npc (npc.id)}<option value={npc.id}>{npc.name}</option>{/each}</select></label>
				<label><span>HOW MANY</span><input type="number" min="1" max="20" bind:value={savedCount} /></label>
				<button type="button" onclick={addSaved} disabled={!selectedNpc || !whole(savedCount, 1, 20)}>ADD SAVED NPC</button>
			{:else}<p>No saved NPCs yet. <a href={campaignPath(campaign.id, 'npcs')}>Create a quick sheet</a></p>{/if}
		</div>
	{/if}
	{#if available.length}
		<div class="pcs">
			{#each available as c (c.id)}
				<button type="button" onclick={() => onaddpc(c)}>+ {c.name}</button>
			{/each}
		</div>
	{/if}
	<form onsubmit={submit}>
		<label class="wide"><span>NPC NAME</span><input bind:value={name} maxlength="60" placeholder="e.g. Ganger" /></label>
		<label><span>REF</span><input type="number" inputmode="numeric" min="0" max="20" bind:value={ref} /></label>
		<label><span>HP</span><input type="number" inputmode="numeric" min="1" max="200" bind:value={hp} /></label>
		<label><span>SP HEAD</span><input type="number" inputmode="numeric" min="0" max="30" bind:value={spHead} /></label>
		<label><span>SP BODY</span><input type="number" inputmode="numeric" min="0" max="30" bind:value={spBody} /></label>
		<label><span>HOW MANY</span><input type="number" inputmode="numeric" min="1" max="20" bind:value={count} /></label>
		<button type="submit" class="add" disabled={!valid}>ADD NPC</button>
	</form>
</Panel>

<style>
	.saved { display: grid; gap: .5rem; margin-bottom: 1rem; min-width: 0; }
	.saved h3 { margin: 0; }
	.saved select { min-width: 0; width: 100%; min-height: 44px; }
	.pcs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-bottom: 0.75rem;
	}

	form {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(5rem, 1fr));
		gap: 0.5rem;
		align-items: end;
	}

	.wide {
		grid-column: 1 / -1;
	}

	label {
		display: grid;
		gap: 0.3rem;
	}

	span {
		font-family: var(--f-label);
		font-size: 0.55rem;
		letter-spacing: 0.12em;
		color: var(--label);
	}

	input {
		width: 100%;
		min-width: 0;
	}

	input,
	button {
		min-height: 44px;
	}

	.add {
		color: var(--bright);
		border-color: var(--bright-dim);
	}
</style>
