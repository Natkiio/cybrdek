<script lang="ts">
  import { campaignPath } from '#lib/campaigns/paths.ts';
  import Panel from '#lib/components/Panel.svelte';
  import { campaign } from '#lib/campaigns/current.svelte.ts';
  import { gm } from '#lib/supabase/gm.svelte.ts';
  import { listTimeline, saveRecap, type TimelineSession } from '#lib/campaigns/recaps.ts';
  import { listEntries } from '#lib/lore/api.ts';
  import { renderBody } from '#lib/lore/render.ts';
  import { latestOnly } from '#lib/lore/latest.ts';

  let sessions = $state<TimelineSession[]>([]);
  let known = $state<Set<string>>(new Set());
  let loaded = $state(false);
  let error = $state('');
  let busy = $state(false);
  let editing = $state<string | null>(null);
  let body = $state('');
  const latest = latestOnly();
  const formatDate = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  async function refresh() {
    const current = latest.begin();
    try {
      const [rows, lore] = await Promise.all([listTimeline(campaign.id), listEntries()]);
      if (!current()) return;
      sessions = rows;
      known = new Set(lore.entries.map((entry) => entry.slug));
      error = '';
    } catch (cause) {
      if (!current()) return;
      error = cause instanceof Error ? cause.message : 'Could not load the timeline.';
    }
    if (current()) loaded = true;
  }
  $effect(() => {
    void gm.userId;
    void campaign.id;
    void refresh();
  });

  function startEdit(session: TimelineSession) {
    editing = session.id;
    body = session.recap?.body ?? '';
  }
  async function save(session: TimelineSession, publish: boolean) {
    busy = true;
    error = (await saveRecap(session.id, body, publish, !!session.recap)) ?? '';
    busy = false;
    if (!error) { editing = null; await refresh(); }
  }
  async function unpublish(session: TimelineSession) {
    if (!session.recap) return;
    busy = true;
    error = (await saveRecap(session.id, session.recap.body, false, true)) ?? '';
    busy = false;
    if (!error) await refresh();
  }
</script>

<svelte:head><title>CAMPAIGN TIMELINE // CYBRDEK</title></svelte:head>
<p><a href="/campaigns">← CAMPAIGN HQ</a></p>
<h1>CAMPAIGN TIMELINE</h1>
<p class="dim">Sessions and recaps for {campaign.name}.</p>
{#if !gm.userId}
  <Panel><p><a href="/account">Sign in</a> to see your campaign timeline.</p></Panel>
{:else if !loaded}
  <Panel><p>LOADING…</p></Panel>
{:else}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if sessions.length === 0}<Panel><p>No sessions yet. The GM can schedule one from Campaign HQ.</p></Panel>{/if}
  <div class="timeline">
    {#each sessions as session (session.id)}
      <Panel title={formatDate(session.starts_at)}>
        {#if session.note}<p class="note">{session.note}</p>{/if}
        {#if session.recap?.published_at}<p class="stamp">RECAP PUBLISHED</p>{:else if gm.isGm && session.recap}<p class="stamp">GM DRAFT</p>{/if}
        {#if editing === session.id && gm.isGm}
          <label for="recap-{session.id}">RECAP</label>
          <textarea id="recap-{session.id}" maxlength="5000" rows="9" bind:value={body}></textarea>
          <p class="dim">Markdown and [[Lore Title]] links are supported. Only revealed lore becomes a link for players.</p>
          <div class="actions">
            <button type="button" disabled={busy} onclick={() => save(session, false)}>SAVE DRAFT</button>
            <button type="button" disabled={busy || !body.trim() || new Date(session.starts_at).getTime() > Date.now()} onclick={() => save(session, true)}>PUBLISH</button>
            <button type="button" onclick={() => (editing = null)}>CANCEL</button>
          </div>
        {:else}
          {#if session.recap}<div class="recap">{@html renderBody(session.recap.body, known, campaignPath(campaign.id, 'lore'))}</div>{:else}<p class="dim">NO RECAP YET</p>{/if}
          {#if gm.isGm}<div class="actions"><button type="button" onclick={() => startEdit(session)}>{session.recap ? 'EDIT RECAP' : 'WRITE RECAP'}</button>{#if session.recap?.published_at}<button type="button" disabled={busy} onclick={() => unpublish(session)}>UNPUBLISH</button>{/if}</div>{/if}
        {/if}
      </Panel>
    {/each}
  </div>
{/if}

<style>
  .timeline { display: grid; gap: .75rem; max-width: 70rem; }
  @media (min-width: 900px) { .timeline { border-left: 2px solid var(--red); padding-left: 1.5rem; } }
  .dim, .stamp { color: var(--muted); }
  .stamp { font-size: .75rem; letter-spacing: .1em; }
  .note { color: var(--label); }
  .error { color: var(--red-soft); }
  .recap { overflow-wrap: anywhere; }
  textarea { display: block; width: 100%; min-height: 12rem; margin-top: .5rem; }
  button { min-height: 44px; }
  .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .8rem; }
</style>
