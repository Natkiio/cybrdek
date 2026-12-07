<script lang="ts">
  import Panel from '#lib/components/Panel.svelte';
  import { campaign } from '#lib/campaigns/current.svelte.ts';
  import { gm } from '#lib/supabase/gm.svelte.ts';
  import { loadCalendar, removeCalendarEvent, saveCalendarEvent, setGameDay, type CalendarEvent, type EventKind } from '#lib/calendar/api.ts';
  import { latestOnly } from '#lib/lore/latest.ts';

  let day = $state(1);
  let chosenDay = $state(1);
  let events = $state<CalendarEvent[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state('');
  let editing = $state<string | null>(null);
  let title = $state('');
  let note = $state('');
  let eventDay = $state(1);
  let kind = $state<EventKind>('other');
  const latest = latestOnly();
  const upcoming = $derived(events.filter((event) => event.day_number >= day));
  const overdue = $derived(events.filter((event) => event.day_number < day));

  async function refresh() {
    const current = latest.begin();
    const result = await loadCalendar(campaign.id);
    if (!current()) return;
    day = result.day;
    chosenDay = result.day;
    eventDay = result.day;
    events = result.events;
    error = result.error ?? '';
    loaded = true;
  }
  $effect(() => {
    void gm.userId;
    void campaign.id;
    void refresh();
  });

  async function changeDay(next: number) {
    if (!Number.isInteger(next) || next < 1 || next > 1000000) return;
    busy = true;
    error = (await setGameDay(campaign.id, next)) ?? '';
    busy = false;
    if (!error) await refresh();
  }
  function edit(event: CalendarEvent) {
    editing = event.id;
    title = event.title;
    note = event.note;
    eventDay = event.day_number;
    kind = event.kind;
  }
  function clearForm() {
    editing = null;
    title = '';
    note = '';
    eventDay = day;
    kind = 'other';
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!title.trim() || !Number.isInteger(eventDay) || eventDay < 1) return;
    busy = true;
    error = (await saveCalendarEvent(campaign.id, { id: editing ?? undefined, day_number: eventDay, title, note, kind })) ?? '';
    busy = false;
    if (!error) { clearForm(); await refresh(); }
  }
  async function remove(id: string) {
    if (!confirm('Remove this calendar event?')) return;
    busy = true;
    error = (await removeCalendarEvent(campaign.id, id)) ?? '';
    busy = false;
    if (!error) await refresh();
  }
</script>

<svelte:head><title>GAME CALENDAR // CYBRDEK</title></svelte:head>
<p><a href="/campaigns">← CAMPAIGN HQ</a></p>
<h1>GAME CALENDAR</h1>
<p class="dim">In-world days for {campaign.name}. Session dates are scheduled separately.</p>
{#if !gm.userId}
  <Panel><p><a href="/account">Sign in</a> to see your campaign calendar.</p></Panel>
{:else if !loaded}
  <Panel><p>LOADING…</p></Panel>
{:else}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="layout">
    <div>
      <Panel title="CURRENT DAY">
        <p class="today">DAY {day}</p>
        {#if gm.isGm}
          <div class="controls">
            <button type="button" disabled={busy || day >= 1000000} onclick={() => changeDay(day + 1)}>ADVANCE 1 DAY</button>
            <label>SET DAY <input type="number" min="1" max="1000000" bind:value={chosenDay} /></label>
            <button type="button" disabled={busy || chosenDay === day} onclick={() => changeDay(chosenDay)}>SET</button>
          </div>
          <p class="dim">Changing the day is recorded for the campaign.</p>
        {/if}
      </Panel>
      {#if gm.isGm}
        <Panel title={editing ? 'EDIT EVENT' : 'ADD EVENT'}>
          <form onsubmit={save}>
            <label>DAY <input type="number" min="1" max="1000000" required bind:value={eventDay} /></label>
            <label>TYPE <select bind:value={kind}><option value="other">OTHER</option><option value="deadline">DEADLINE</option><option value="rent">RENT</option><option value="healing">HEALING</option></select></label>
            <label>TITLE <input required maxlength="100" bind:value={title} /></label>
            <label>NOTE <textarea maxlength="1000" rows="3" bind:value={note}></textarea></label>
            <div class="actions"><button type="submit" disabled={busy || !title.trim()}>SAVE</button>{#if editing}<button type="button" onclick={clearForm}>CANCEL</button>{/if}</div>
          </form>
        </Panel>
      {/if}
    </div>
    <div>
      <Panel title="UPCOMING">
        {#if upcoming.length === 0}<p class="dim">No upcoming events.</p>{/if}
        {#each upcoming as event (event.id)}
          <article><header><strong>DAY {event.day_number}</strong> <span>{event.kind.toUpperCase()}</span> <small>{event.day_number === day ? 'TODAY' : `IN ${event.day_number - day} DAYS`}</small></header><h2>{event.title}</h2>{#if event.note}<p>{event.note}</p>{/if}{#if gm.isGm}<div class="actions"><button type="button" onclick={() => edit(event)}>EDIT</button><button type="button" disabled={busy} onclick={() => remove(event.id)}>REMOVE</button></div>{/if}</article>
        {/each}
      </Panel>
      {#if overdue.length}<Panel title="PAST / OVERDUE">{#each overdue as event (event.id)}<article><header><strong>DAY {event.day_number}</strong> <span>{event.kind.toUpperCase()}</span></header><h2>{event.title}</h2>{#if event.note}<p>{event.note}</p>{/if}{#if gm.isGm}<div class="actions"><button type="button" onclick={() => edit(event)}>EDIT</button><button type="button" disabled={busy} onclick={() => remove(event.id)}>REMOVE</button></div>{/if}</article>{/each}</Panel>{/if}
    </div>
  </div>
{/if}

<style>
  .layout { display: grid; gap: 1rem; }
  @media (min-width: 900px) { .layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); align-items: start; } }
  .today { color: var(--bright); font-size: 2rem; margin: 0 0 1rem; }
  .dim { color: var(--muted); }
  .error { color: var(--red-soft); }
  .controls, .actions { display: flex; flex-wrap: wrap; gap: .5rem; align-items: end; }
  form { display: grid; gap: .7rem; }
  label { display: grid; gap: .25rem; min-width: 7rem; }
  input, select, textarea { width: 100%; min-height: 44px; }
  button { min-height: 44px; }
  article { border-top: 1px solid var(--frame-dim); padding: .8rem 0; }
  article:first-of-type { border-top: 0; }
  header { display: flex; flex-wrap: wrap; gap: .6rem; color: var(--label); font-size: .75rem; }
  header strong, small { color: var(--bright); }
  h2 { font-size: .9rem; margin: .4rem 0; overflow-wrap: anywhere; }
  article p { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
