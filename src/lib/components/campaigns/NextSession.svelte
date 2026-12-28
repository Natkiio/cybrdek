<script lang="ts">
	import { untrack } from 'svelte';
	import { campaignPath } from '#lib/campaigns/paths.ts';
	let { campaignId }: { campaignId: string } = $props();
	import { myRole } from '#lib/campaigns/api.ts';
	import { listSessions, sessionParty, setRsvp } from '#lib/campaigns/session-api.ts';
	import { nextSession, relativeLabel, tally, type Answer, type Member, type Rsvp, type Session } from '#lib/campaigns/sessions.ts';
	import { latestOnly } from '#lib/lore/latest.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let role = $state<'gm' | 'player' | null>(null);
	let session = $state<Session | null>(null);
	let members = $state<Member[]>([]);
	let answers = $state<Rsvp[]>([]);
	let loading = $state(true);
	let error = $state('');
	let busy = $state(false);
	let now = $state(Date.now());
	const latest = latestOnly();
	const myAnswer = $derived(answers.find(a => a.user_id === gm.userId)?.answer ?? null);
	const party = $derived(tally(members, answers));
	const dateLabel = $derived.by(() => {
		if (!session) return '';
		const parts = new Intl.DateTimeFormat(undefined, {
			weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
		}).formatToParts(new Date(session.starts_at));
		const part = (type: string) => parts.find(p => p.type === type)?.value ?? '';
		return `${part('weekday')} ${part('day')} ${part('month')} · ${part('hour')}:${part('minute')}`.toUpperCase();
	});

	async function load(userId: string) {
		const current = latest.begin();
		loading = true;
		error = '';
		try {
			const membership = await myRole(campaignId, userId);
			if (!current()) return;
			role = membership === 'gm' || membership === 'player' ? membership : null;
			if (!role) { session = null; return; }
			const found = nextSession(await listSessions(campaignId));
			const partyData = found ? await sessionParty(campaignId, found.id) : null;
			if (!current()) return;
			session = found;
			members = partyData?.members ?? [];
			answers = partyData?.answers ?? [];
		} catch {
			if (current()) error = 'Could not load the next session.';
		} finally {
			if (current()) loading = false;
		}
	}

	$effect(() => {
		const user = gm.userId;
		untrack(() => {
			latest.begin();
			role = null;
			session = null;
			if (user) void load(user);
			else loading = false;
		});
	});
	$effect(() => {
		const timer = setInterval(() => { now = Date.now(); }, 60_000);
		return () => clearInterval(timer);
	});

	async function answer(value: Answer) {
		if (!session || busy) return;
		busy = true;
		const next = myAnswer === value ? null : value;
		const failure = await setRsvp(session.id, next, myAnswer !== null);
		if (failure) error = failure;
		else {
			error = '';
			try {
				const data = await sessionParty(campaignId, session.id);
				members = data.members;
				answers = data.answers;
			} catch { error = 'Answer saved, but the party tally could not refresh.'; }
		}
		busy = false;
	}
</script>

{#if gm.userId && (loading || role)}
	<section class="card" aria-labelledby="session-title">
		<h2 id="session-title">NEXT SESSION</h2>
		{#if loading}<p class="dim">LOADING…</p>
		{:else if session}
			<p class="date">{dateLabel} <span>{relativeLabel(session.starts_at, new Date(now))}</span></p>
			{#if session.note}<p class="note">{session.note}</p>{/if}
			{#if role === 'player' && new Date(session.starts_at).getTime() > now}
				<div class="answers" role="group" aria-label="Your availability">
					{#each ['in', 'maybe', 'out'] as value}
						<button type="button" aria-pressed={myAnswer === value} disabled={busy} onclick={() => answer(value as Answer)}>{value.toUpperCase()}</button>
					{/each}
				</div>
			{/if}
			<p class="tally">{party.counts.in} IN · {party.counts.maybe} MAYBE · {party.counts.out} OUT · {party.counts.noAnswer} NO ANSWER</p>
			<div class="names">
				{#each ['in', 'maybe', 'out', 'noAnswer'] as key}
					{#if party.names[key as Answer | 'noAnswer'].length}<p><span>{key === 'noAnswer' ? 'NO ANSWER' : key.toUpperCase()}:</span> {party.names[key as Answer | 'noAnswer'].join(', ')}</p>{/if}
				{/each}
			</div>
		{:else}<p class="dim">NO SESSION SCHEDULED</p>{#if role === 'gm'}<a href={campaignPath(campaignId) + '#schedule-session'}>SCHEDULE SESSION →</a>{/if}{/if}
		{#if error}<p class="error" role="status">{error}</p>{/if}
	</section>
{/if}

<style>
	.card { border: 1px solid var(--frame-dim); background: var(--bg-1); padding: 0.9rem; margin-bottom: 0.75rem; min-width: 0; }
	h2 { color: var(--label); font-size: 0.7rem; margin: 0 0 0.75rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--frame-dim); }
	h2::before { content: '// '; color: var(--red); }
	.date { color: var(--bright); font-family: var(--f-label); font-size: 0.85rem; line-height: 1.6; margin: 0; }
	.date span { color: var(--red); margin-left: 0.4rem; white-space: nowrap; }
	.note { white-space: pre-wrap; overflow-wrap: anywhere; }
	.answers { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.answers button { min-height: 44px; flex: 1 1 5rem; border: 1px solid var(--frame-dim); }
	.answers button[aria-pressed='true'] { border-color: var(--bright); color: var(--bright); background: var(--bg-3); }
	.tally { color: var(--value); font-size: 0.8rem; line-height: 1.6; }
	.names { color: var(--muted); font-size: 0.75rem; overflow-wrap: anywhere; }
	.names p { margin: 0.25rem 0; }
	.names span { color: var(--label); }
	.dim { color: var(--muted); }
	.error { color: var(--red-soft); }
	a { display: inline-flex; align-items: center; min-height: 44px; color: var(--bright); }
</style>
