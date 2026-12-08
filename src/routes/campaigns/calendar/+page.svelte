<script lang="ts">
  import Panel from '#lib/components/Panel.svelte';
  import { campaign } from '#lib/campaigns/current.svelte.ts';
  import { gm } from '#lib/supabase/gm.svelte.ts';
  import { loadCalendar, removeCalendarEvent, saveCalendarEvent, setCampaignStart, setGameDate, type CalendarEvent, type EventKind } from '#lib/calendar/api.ts';
  import { addGameDays, formatGameDate, gameDayNumber, gameDaysBetween, isGameDate } from '#lib/calendar/dates.ts';
  import { latestOnly } from '#lib/lore/latest.ts';

  let startDate = $state<string | null>(null);
  let gameDate = $state<string | null>(null);
  let chosenDate = $state('');
  let chosenStart = $state('');
  let events = $state<CalendarEvent[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state('');
  let editing = $state<string | null>(null);
  let title = $state('');
  let note = $state('');
  let eventDate = $state('');
  let kind = $state<EventKind>('other');
  const latest = latestOnly();
  const upcoming = $derived(gameDate ? events.filter((event) => event.event_date >= gameDate!) : events);
  const overdue = $derived(gameDate ? events.filter((event) => event.event_date < gameDate!) : []);

  async function refresh() {
    const current = latest.begin();
    const result = await loadCalendar(campaign.id);
    if (!current()) return;
    startDate = result.startDate;
    gameDate = result.gameDate;
    chosenDate = result.gameDate ?? '';
    chosenStart = result.startDate ?? '';
    eventDate = result.gameDate ?? '';
    events = result.events;
    error = result.error ?? '';
    loaded = true;
  }
  $effect(() => {
    void gm.userId;
    void campaign.id;
    void refresh();
  });

  async function changeDate(next: string) {
    if (!isGameDate(next)) return;
    busy = true;
    error = (await setGameDate(campaign.id, next)) ?? '';
    busy = false;
    if (!error) await refresh();
  }
  async function changeStart(next: string) {
    if (!isGameDate(next)) return;
    busy = true;
    error = (await setCampaignStart(campaign.id, next)) ?? '';
    busy = false;
    if (!error) await refresh();
  }
  function edit(event: CalendarEvent) {
    editing = event.id;
    title = event.title;
    note = event.note;
    eventDate = event.event_date;
    kind = event.kind;
  }
  function clearForm() {
    editing = null;
    title = '';
    note = '';
    eventDate = gameDate ?? '';
    kind = 'other';
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!title.trim() || !isGameDate(eventDate)) return;
    busy = true;
    error = (await saveCalendarEvent(campaign.id, { id: editing ?? undefined, event_date: eventDate, title, note, kind })) ?? '';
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
<p class="dim">In-game dates for {campaign.name}. Session dates are scheduled separately. Reminders are notes only.</p>
{#if !gm.userId}
  <Panel><p><a href="/account">Sign in</a> to see your campaign calendar.</p></Panel>
{:else if !loaded}
  <Panel><p>LOADING…</p></Panel>
{:else}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="layout">
    <div>
      <Panel title="GAME DATE">
        {#if gameDate && startDate}
          <p class="today">{formatGameDate(gameDate)}</p>
          <p class="dim">Day {gameDayNumber(startDate, gameDate)} of the campaign</p>
        {:else}
          <p class="dim">The GM has not set the campaign start date yet.</p>
        {/if}
        {#if gm.isGm}
          <div class="controls">
            {#if gameDate && gameDate < '9999-12-31'}<button type="button" disabled={busy} onclick={() => changeDate(addGameDays(gameDate!, 1))}>ADVANCE 1 DAY</button>{/if}
            <label>{gameDate ? 'SET DATE' : 'START DATE'} <input type="date" min={startDate ?? '0001-01-01'} max="9999-12-31" required bind:value={chosenDate} /></label>
            <button type="button" disabled={busy || !isGameDate(chosenDate) || chosenDate === gameDate || !!(startDate && chosenDate < startDate)} onclick={() => changeDate(chosenDate)}>SET</button>
          </div>
          <p class="dim">Date changes, including corrections backwards, are recorded. The start date anchors Day 1.</p>
          {#if startDate && gameDate}
            <details class="start-correction">
              <summary>CHANGE START DATE</summary>
              <p class="dim">Correcting Day 1 changes the day count. It leaves the game date and reminders alone and is recorded.</p>
              <div class="controls">
                <label>CAMPAIGN START <input type="date" min="0001-01-01" max={gameDate} required bind:value={chosenStart} /></label>
                <button type="button" disabled={busy || !isGameDate(chosenStart) || chosenStart === startDate || chosenStart > gameDate} onclick={() => changeStart(chosenStart)}>SAVE START DATE</button>
              </div>
            </details>
          {/if}
        {/if}
      </Panel>
      {#if gm.isGm}
        <Panel title={editing ? 'EDIT EVENT' : 'ADD EVENT'}>
          <form onsubmit={save}>
            <label>DATE <input type="date" min="0001-01-01" max="9999-12-31" required bind:value={eventDate} /></label>
            <label>TYPE <select bind:value={kind}><option value="other">OTHER</option><option value="deadline">DEADLINE</option><option value="rent">RENT</option><option value="healing">HEALING</option></select></label>
            <label>TITLE <input required maxlength="100" bind:value={title} /></label>
            <label>NOTE <textarea maxlength="1000" rows="3" bind:value={note}></textarea></label>
            <div class="actions"><button type="submit" disabled={busy || !title.trim() || !isGameDate(eventDate)}>SAVE</button>{#if editing}<button type="button" onclick={clearForm}>CANCEL</button>{/if}</div>
          </form>
        </Panel>
      {/if}
    </div>
    <div>
      <Panel title="UPCOMING">
        {#if upcoming.length === 0}<p class="dim">No upcoming events.</p>{/if}
        {#each upcoming as event (event.id)}
          <article><header><strong>{formatGameDate(event.event_date)}</strong> <span>{event.kind.toUpperCase()}</span> {#if gameDate}<small>{event.event_date === gameDate ? 'TODAY' : `IN ${gameDaysBetween(gameDate, event.event_date)} DAYS`}</small>{/if}</header><h2>{event.title}</h2>{#if event.note}<p>{event.note}</p>{/if}{#if gm.isGm}<div class="actions"><button type="button" onclick={() => edit(event)}>EDIT</button><button type="button" disabled={busy} onclick={() => remove(event.id)}>REMOVE</button></div>{/if}</article>
        {/each}
      </Panel>
      {#if overdue.length}<Panel title="PAST / OVERDUE">{#each overdue as event (event.id)}<article><header><strong>{formatGameDate(event.event_date)}</strong> <span>{event.kind.toUpperCase()}</span></header><h2>{event.title}</h2>{#if event.note}<p>{event.note}</p>{/if}{#if gm.isGm}<div class="actions"><button type="button" onclick={() => edit(event)}>EDIT</button><button type="button" disabled={busy} onclick={() => remove(event.id)}>REMOVE</button></div>{/if}</article>{/each}</Panel>{/if}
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
  .start-correction { margin-top: 1rem; }
  summary { cursor: pointer; min-height: 44px; color: var(--bright); }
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
