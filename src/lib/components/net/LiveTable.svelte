<script lang="ts">
  import { staircaseRows } from '#lib/net/staircase.ts';
  import { readArchitectures } from '#lib/net/api.ts';
  import { endLiveRun, readLiveRun, startLiveRun, watchLiveRun, type LiveRun } from '#lib/net/live.ts';
  import { listParty, type PartyMember } from '#lib/campaigns/party.ts';

  let { campaignId, isGm, summaryOnly = false }: { campaignId: string; isGm: boolean; summaryOnly?: boolean } = $props();
  let run = $state<LiveRun | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  let architectureOptions = $state<{ id: string; name: string }[]>([]);
  let party = $state<PartyMember[]>([]);
  let architectureId = $state('');
  let runnerKey = $state('');
  let request = 0;

  async function refresh() {
    const mine = ++request;
    const result = await readLiveRun(campaignId);
    if (mine !== request) return;
    loading = false;
    if ('error' in result) { run = null; error = result.error ?? 'The table view is unavailable.'; }
    else { run = result.value; error = ''; }
  }

  async function choices() {
    if (!isGm || summaryOnly) return;
    const [architectures, members] = await Promise.all([readArchitectures(campaignId), listParty(campaignId)]);
    if (!('error' in architectures)) {
      architectureOptions = architectures.architectures
        .filter((a) => a.floors.some((f) => !('revealed' in f) || f.revealed))
        .map((a) => ({ id: a.id, name: a.name }));
      architectureId = architectureOptions[0]?.id ?? '';
    }
    if (!('error' in members)) {
      party = members.filter((p) => p.character.extra.role === 'netrunner');
      runnerKey = party[0]?.key ?? '';
    }
  }

  $effect(() => {
    const stop = watchLiveRun(campaignId, () => void refresh());
    void choices();
    const offline = () => { ++request; run = null; error = 'Go online to see the live run.'; loading = false; };
    window.addEventListener('offline', offline);
    return () => { ++request; run = null; stop(); window.removeEventListener('offline', offline); };
  });

  async function start() {
    if (!architectureId || !runnerKey) return;
    const [runner, ...parts] = runnerKey.split('/');
    busy = true;
    const problem = await startLiveRun(campaignId, architectureId, runner, parts.join('/'));
    busy = false;
    if (problem) error = problem;
    else await refresh();
  }
  async function end() {
    busy = true;
    const problem = await endLiveRun(campaignId);
    busy = false;
    if (problem) error = problem;
    else await refresh();
  }
</script>

{#if summaryOnly}
  <div class="summary" aria-label="Live NET tracking">
    <strong>LIVE NET RUN</strong>
    {#if run}<span>{run.runnerName} · {run.jackedIn ? (run.positionLabel ?? 'Position unrevealed') : 'Waiting to Jack In'} · {run.spent} NET Actions spent</span>
    {:else}<span>{loading ? 'Checking…' : 'No shared run'}</span>{/if}
    <a href="/net/table">TABLE VIEW →</a>
  </div>
{:else}
  <section class="table" aria-label="NET table view">
    <div class="top">
      <div><h2>TABLE VIEW</h2><p class="dim">Shared, read-only revealed path.</p></div>
      <button type="button" onclick={() => void refresh()}>REFRESH</button>
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if loading}<p>CHECKING LIVE RUN…</p>
    {:else if !run}<p class="dim">No shared NET run is active.</p>
    {:else}
      <p class="status" role="status">{run.runnerName} · {run.jackedIn ? (run.positionLabel ?? 'Position unrevealed') : 'Waiting to Jack In'} · {run.spent} NET Actions spent this Turn</p>
      <h3>{run.architectureName}</h3>
      {@const arrival = run.floors.find(floor => floor.id === run?.arrivalFrom)}
      {#if arrival}<p class="dim">Arrived via {arrival.label}</p>{/if}
      <ol class="path" class:branch={!!run.connections} aria-label="Revealed NET path">
        {#each (run.connections ? staircaseRows(run.floors, run.connections) : run.floors.map(floor => [floor])) as row, depth (depth)}
          <li class="level" style:--depth={Math.min(depth, 4)}>
            {#each row as floor (floor.id)}
              <article class:here={run.floorId === floor.id}>
                <div class="floor"><span>FLOOR {String(depth + 1).padStart(2, '0')}</span><strong>{floor.label}</strong>{#if run.floorId === floor.id}<b>CURRENT</b>{/if}</div>
                {#if run.connections}
                  {@const exits = run.connections.flatMap(edge => edge.from === floor.id ? run?.floors.find(f => f.id === edge.to)?.label ?? [] : [])}
                  {#if exits.length}<p class="dim">{run.lockedExits?.includes(floor.id) ? 'Blocked exits' : 'Exits'} ? {exits.join(' / ')}</p>{/if}
                {/if}
                {#if floor.entries.length}<ul>{#each floor.entries as entry (entry.id)}<li><strong>{entry.name}</strong>{#if entry.playerText}<p>{entry.playerText}</p>{/if}</li>{/each}</ul>{/if}
              </article>
            {/each}
          </li>
        {/each}
      </ol>
      <p class="dim">Only revealed floors appear here. The runner moves on their own sheet.</p>
    {/if}
    {#if isGm}
      <div class="manage">
        <h3>GM CONTROL</h3>
        <label>ARCHITECTURE <select bind:value={architectureId} disabled={busy}>
          {#each architectureOptions as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
        </select></label>
        <label>RUNNER <select bind:value={runnerKey} disabled={busy}>
          {#each party as member (member.key)}<option value={member.key}>{member.name}</option>{/each}
        </select></label>
        <div class="actions">
          <button type="button" disabled={busy || !architectureId || !runnerKey} onclick={() => void start()}>{run ? 'START NEW RUN' : 'START SHARED RUN'}</button>
          {#if run}<button type="button" disabled={busy} onclick={() => void end()}>END SHARED RUN</button>{/if}
        </div>
        {#if !architectureOptions.length || !party.length}<p class="dim">A revealed Architecture and a Netrunner character in this campaign are needed.</p>{/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .summary, .top, .actions, .floor { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; }
  .summary { border: 1px solid var(--frame-dim); padding: 0.6rem; margin-bottom: 0.7rem; }
  .summary strong, .floor span { font-family: var(--f-label); font-size: 0.65rem; color: var(--label); }
  .summary a { margin-left: auto; }
  .top { justify-content: space-between; }
  h2, h3 { margin: 0; color: var(--bright); }
  .dim { color: var(--muted); }
  .error { color: var(--red-soft); }
  .status { padding: 0.6rem; border: 1px solid var(--bright-dim); color: var(--bright); }
  .path { list-style: none; padding: 0; display: grid; gap: 0.6rem; }
  .path article { border: 1px solid var(--frame-dim); border-left: 2px solid var(--red); padding: 0.7rem; }
  .path article.here { border-color: var(--bright); }
  .floor strong { color: var(--value); }
  .floor b { color: var(--bright); font-size: 0.75rem; }
  .path ul { margin: 0.6rem 0 0; padding-left: 1.4rem; }
  .path ul li { padding: 0.25rem 0; }
  .path ul p { margin: 0.2rem 0; white-space: pre-wrap; }
  .manage { margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--frame-dim); }
  label { display: grid; gap: 0.3rem; margin: 0.7rem 0; max-width: 24rem; }
  select { width: 100%; }
  button, select, a { min-height: 44px; }
  @media (min-width: 900px) { .path:not(.branch) { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .level { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 0.5rem; margin-inline-start: calc(var(--depth) * min(2vw, 1rem)); }
  .path:not(.branch) .level { margin-inline-start: 0; }
  .path article { min-width: 0; overflow-wrap: anywhere; }
</style>
