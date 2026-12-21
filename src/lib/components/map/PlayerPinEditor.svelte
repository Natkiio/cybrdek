<script lang="ts">
  import Panel from '#lib/components/Panel.svelte';
  import LoreSelect from '#lib/components/map/LoreSelect.svelte';
  import type { LoreEntry } from '#lib/lore/types.ts';
  import type { Size } from '#lib/map/types.ts';
  import { PARTY_PIN_CATEGORIES, PARTY_PIN_LABELS, pinProblems, type PlayerPinDraft } from '#lib/map/player-pins.ts';

  let { draft = $bindable(), map, entries, isNew, busy, error, onsave, ondelete, onmove, oncancel }: {
    draft: PlayerPinDraft; map: Size; entries: readonly LoreEntry[]; isNew: boolean;
    busy: boolean; error: string; onsave: () => void; ondelete: () => void;
    onmove: () => void; oncancel: () => void;
  } = $props();
  let tried = $state(false);
  let confirmDelete = $state(false);
  const problems = $derived(pinProblems(draft, map));
  function submit(event: SubmitEvent) {
    event.preventDefault();
    tried = true;
    if (!problems.length) onsave();
  }
</script>

<form onsubmit={submit}>
  <Panel title={isNew ? 'NEW PARTY PIN' : 'EDIT PARTY PIN'}>
    <label>NAME <input required maxlength="80" bind:value={draft.label} /></label>
    <label>CATEGORY <select bind:value={draft.category}>
      {#each PARTY_PIN_CATEGORIES as category}<option value={category}>{PARTY_PIN_LABELS[category]}</option>{/each}
    </select></label>
    <label>NOTE <textarea maxlength="500" rows="4" bind:value={draft.note}></textarea></label>
    <LoreSelect {entries} bind:value={draft.lore_entry_id} />
    <p class="dim">Only already revealed lore can be linked. Party pins are visible to players, not the GM.</p>
    <p class="dim">At x {Math.round(draft.x)}, y {Math.round(draft.y)}. <button type="button" onclick={onmove}>MOVE</button></p>
    {#if tried && problems.length}<ul class="error">{#each problems as problem}<li>{problem}</li>{/each}</ul>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="submit" disabled={busy}>SAVE PARTY PIN</button>
      <button type="button" onclick={oncancel}>CANCEL</button>
      {#if !isNew}
        <button type="button" disabled={busy} onclick={() => confirmDelete ? ondelete() : confirmDelete = true}>
          {confirmDelete ? 'CONFIRM DELETE' : 'DELETE'}
        </button>
      {/if}
    </div>
  </Panel>
</form>

<style>
  label { display: grid; gap: 0.35rem; margin-bottom: 0.7rem; font-family: var(--f-label); font-size: 0.7rem; color: var(--label); }
  input, select, textarea { width: 100%; color: var(--value); }
  .dim { color: var(--muted); font-size: 0.82rem; }
  .error { color: var(--red-soft); }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  button { min-height: 44px; }
</style>
