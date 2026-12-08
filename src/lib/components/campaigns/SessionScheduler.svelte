<script lang="ts">
	import Panel from '#lib/components/Panel.svelte';
	import { listSessions, saveSession, cancelSession } from '#lib/campaigns/session-api.ts';
	import type { Session } from '#lib/campaigns/sessions.ts';
	import { latestOnly } from '#lib/lore/latest.ts';

	let { campaignId }: { campaignId: string } = $props();
	let sessions = $state<Session[]>([]);
	let editing = $state<string | null>(null);
	let startsAt = $state('');
	let note = $state('');
	let busy = $state(false);
	let error = $state('');
	let loaded = $state(false);
	const latest = latestOnly();
	const upcoming = $derived(sessions.filter(s => Date.parse(s.starts_at) > Date.now()));

	async function refresh() {
		const current = latest.begin();
		try {
			const found = await listSessions(campaignId);
			if (current()) { sessions = found; loaded = true; error = ''; }
		} catch {
			if (current()) { error = 'Could not load sessions.'; loaded = true; }
		}
	}
	$effect(() => { void campaignId; void refresh(); });

	function localInput(date: string): string {
		const d = new Date(date);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}
	function edit(session: Session) {
		editing = session.id;
		startsAt = localInput(session.starts_at);
		note = session.note;
		error = '';
	}
	function reset() { editing = null; startsAt = ''; note = ''; }
	async function save(event: SubmitEvent) {
		event.preventDefault();
		const date = new Date(startsAt);
		if (Number.isNaN(date.getTime())) { error = 'Choose a valid date and time.'; return; }
		busy = true;
		error = await saveSession(campaignId, date.toISOString(), note, editing ?? undefined) ?? '';
		if (!error) { reset(); await refresh(); }
		busy = false;
	}
	async function cancel(session: Session) {
		if (!confirm(`Cancel the session on ${new Date(session.starts_at).toLocaleString()}?`)) return;
		busy = true;
		error = await cancelSession(session.id) ?? '';
		if (!error) { if (editing === session.id) reset(); await refresh(); }
		busy = false;
	}
</script>

<div id="schedule-session">
	<Panel title="SCHEDULE SESSION">
		<form onsubmit={save}>
			<label>Date and time <input type="datetime-local" required bind:value={startsAt} /></label>
			<label>GM note <textarea maxlength="280" rows="3" bind:value={note} placeholder="Optional note for the crew"></textarea></label>
			<div class="actions"><button class="primary" type="submit" disabled={busy}>{editing ? 'SAVE SESSION' : 'SCHEDULE SESSION'}</button>{#if editing}<button type="button" disabled={busy} onclick={reset}>DISCARD EDIT</button>{/if}</div>
		</form>
		{#if error}<p class="error" role="status">{error}</p>{/if}
		<h3>UPCOMING SESSIONS</h3>
		{#if !loaded}<p class="dim">LOADING…</p>
		{:else if upcoming.length === 0}<p class="dim">NO SESSION SCHEDULED</p>
		{:else}<ul>{#each upcoming as session (session.id)}<li><div><strong>{new Date(session.starts_at).toLocaleString()}</strong>{#if session.note}<p>{session.note}</p>{/if}</div><div class="actions"><button type="button" disabled={busy} onclick={() => edit(session)}>EDIT</button><button type="button" disabled={busy} onclick={() => cancel(session)}>CANCEL</button></div></li>{/each}</ul>{/if}
	</Panel>
</div>

<style>
	form, label { display: grid; gap: 0.4rem; }
	form { gap: 0.8rem; }
	label { color: var(--label); font-size: 0.8rem; }
	input, textarea { width: 100%; min-width: 0; }
	input, button { min-height: 44px; }
	textarea { resize: vertical; }
	.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.actions button { flex: 1 1 7rem; }
	.primary { color: var(--bright); border-color: var(--bright); }
	h3 { color: var(--label); font-size: 0.7rem; margin: 1.5rem 0 0.5rem; }
	ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.5rem; }
	li { border-top: 1px solid var(--frame-dim); padding: 0.75rem 0; display: grid; gap: 0.5rem; overflow-wrap: anywhere; }
	li strong { color: var(--value); }
	li p { white-space: pre-wrap; margin: 0.3rem 0; }
	.error { color: var(--red-soft); }
	.dim { color: var(--muted); }
</style>
