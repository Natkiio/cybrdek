<script lang="ts">
	// Home: the dashboard the boot sequence lands on (#101). Your character at a
	// glance, the latest rolls, and where to go next.
	import { untrack } from 'svelte';
	import { latestOnly } from '#lib/lore/latest.ts';
	import RollLog from '#lib/components/RollLog.svelte';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { summarise, type PartyMember } from '#lib/campaigns/party.ts';
	import { listCharacters } from '#lib/storage/characters.ts';
	import { characterSync } from '#lib/sync/characters.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';

	let me = $state<{ id: string; summary: PartyMember } | null>(null);
	let runners = $state<{ id: string; summary: PartyMember }[]>([]);
	let loaded = $state(false);
	const latest = latestOnly();
	const resumeKey = (owner: string | null) => `cybrdek:resume:${owner ?? 'device'}`;
	let viewer: string | null | undefined;

	async function load(owner: string | null) {
		const current = latest.begin();
		const rows = await listCharacters();
		if (!current() || owner !== gm.userId || !gm.session) return;
		runners = rows.flatMap(character => {
			const summary = summarise(character.id, character);
			return summary ? [{ id: character.id, summary }] : [];
		});
		let preferred: string | null = null;
		try { preferred = localStorage.getItem(resumeKey(owner)); } catch { /* Device storage may be blocked. */ }
		me = runners.find(runner => runner.id === preferred) ?? runners[0] ?? null;
		loaded = true;
	}

	// Wait only for the session (no network), never for the online GM check:
	// the device's runners must show even on a stalled connection.
	$effect(() => {
		const owner = gm.userId;
		const ready = gm.session;
		void characterSync.revision;
		untrack(() => {
			if (!ready || viewer !== owner) {
				latest.begin();
				me = null;
				runners = [];
				loaded = false;
			}
			viewer = owner;
			if (ready) void load(owner);
		});
	});

	function chooseRunner(event: Event) {
		const select = event.currentTarget as HTMLSelectElement;
		me = runners.find(runner => runner.id === select.value) ?? me;
		if (me) try { localStorage.setItem(resumeKey(gm.userId), me.id); } catch { /* Choice lasts this visit. */ }
		const details = select.closest('details');
		if (details) { details.open = false; details.querySelector('summary')?.focus(); }
	}

	// Two letters for the avatar until portraits arrive (#87): "Vex" → VE, "Johnny Silverhand" → JS.
	const initials = (name: string) => {
		const words = name.trim().split(/\s+/).filter(Boolean);
		const letters = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '');
		return letters.slice(0, 2).toUpperCase() || '??';
	};
	const pct = (m: PartyMember) => (m.maxHp ? Math.round((m.hp / m.maxHp) * 100) : 0);
</script>

<svelte:head><title>CYBRDEK</title></svelte:head>

<h1 class="sr-only">Home</h1>

{#if gm.ready && !gm.email}
	<!-- Signed out (#109): one account for everything, or carry on without one. -->
	<section class="welcome" aria-labelledby="welcome-title">
		<h2 id="welcome-title" class="section-title">NEW HERE?</h2>
		<p class="dim">One account keeps your characters safe and lets you join a campaign or run your own as its GM.</p>
		<div class="choices">
			<a href="/account">LOG IN</a>
			<a href="/account?new" class="primary">CREATE ACCOUNT</a>
		</div>
	</section>
{/if}

<div class="dashboard wide-page">
<section class="next" aria-labelledby="next-title">
	<header class="table-head"><h2 id="next-title" class="section-title">NEXT UP</h2><p class="table-name">{campaign.name}</p></header>
	{#if gm.isGm}
		<div class="gm-task"><div><span class="kicker">YOUR TABLE</span><h3>Run the fight</h3><p class="dim small">Open your campaign's combat console.</p></div><a class="primary task-link" href="/combat">RUN COMBAT →</a></div>
	{/if}
	{#if !loaded}
		<p class="dim">LOADING…</p>
	{:else if me}
		{@const m = me.summary}
		<section class="me" class:hurt={m.wound !== 'unhurt'} class:critical={m.wound === 'mortally'} aria-label="Your character">
			<span class="kicker">RESUME RUNNER</span>
			<div class="who">
				<div class="avatar" aria-hidden="true">{initials(m.name)}</div>
				<div class="name"><span class="handle">{m.name}</span><span class="dim">{m.role} {m.rank}</span></div>
			</div>
			<div class="hp-line"><span class="hp">{m.hp}<span class="dim">{' '}/ {m.maxHp} HP</span></span><span class="wound">{m.woundLabel}</span></div>
			<div class="track" aria-hidden="true"><div class="bar" style:width="{pct(m)}%"></div></div>
			<p class="dim small">SP head {m.sp.head} · body {m.sp.body}{#if m.injuries.length}{' '}· {m.injuries.length} injur{m.injuries.length === 1 ? 'y' : 'ies'}: {m.injuries.join(', ')}{/if}</p>
			<div class="resume-actions">
				<a class="open" class:primary={!gm.isGm} href="/characters/{encodeURIComponent(me.id)}">SHEET →</a>
				{#if runners.length > 1}
					<details class="runner-switch"><summary>SWITCH RUNNER</summary><label>Resume runner<select value={me.id} onchange={chooseRunner}>{#each runners as runner (runner.id)}<option value={runner.id}>{runner.summary.name} · {runner.summary.role}</option>{/each}</select></label></details>
				{:else}<a class="switch-link" href="/characters">ALL RUNNERS</a>{/if}
			</div>
		</section>
	{:else}
		<section class="me empty" aria-label="Your character"><p>No character on this device yet.</p><a class="open" class:primary={!gm.isGm} href="/characters/new">+ MAKE A CHARACTER</a></section>
	{/if}
	<nav class="table-tools" aria-label="Table tools">
		{#if !gm.isGm}<a href="/combat"><span class="kicker">COMBAT</span><span>The fight tracker</span></a>{/if}
		<a href="/map"><span class="kicker">MAP</span><span>{campaign.name}</span></a>
		<a href="/dice"><span class="kicker">DICE</span><span>Free roller</span></a>
		<a href="/lore"><span class="kicker">LORE</span><span>People, places, factions</span></a>
	</nav>
</section>
<div class="roll-column"><RollLog secondaryControls /></div>
</div>

<style>
	.welcome {
		border: 1px solid var(--frame-dim);
		padding: 0.75rem;
		margin-bottom: 1rem;
	}

	.welcome p {
		margin: 0.25rem 0 0.75rem;
	}

	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.choices a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--frame-dim);
		color: var(--value);
		flex: 1 1 10rem;
		text-decoration: none;
	}

	.choices .primary {
		color: var(--bright);
		border-color: var(--bright);
	}

	.me {
		border: 1px solid var(--red);
		background: var(--bg-1);
		box-shadow: 0 0 18px var(--red-glow);
		padding: 0.9rem;
		margin-bottom: 1.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}

	.me.empty {
		align-items: flex-start;
	}

	.who {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.avatar {
		width: 3.5rem;
		height: 3.5rem;
		flex: none;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--red);
		background: var(--bg-2);
		color: var(--red);
		font-family: var(--f-label);
		font-size: 1.1rem;
	}

	.name {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.handle {
		font-family: var(--f-label);
		font-size: 1.1rem;
		letter-spacing: 0.05em;
		color: var(--bright);
		text-transform: uppercase;
		overflow-wrap: anywhere;
	}

	.open {
		margin-left: auto;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		padding: 0 0.8rem;
		border: 1px solid var(--red);
		color: var(--red);
		letter-spacing: 0.1em;
		font-size: 0.8rem;
		white-space: nowrap;
	}

	.me.empty .open {
		margin-left: 0;
	}

	.hp-line {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem;
	}

	.hp {
		font-family: var(--f-text);
		font-weight: 700;
		font-size: 1.9rem;
		color: var(--bright);
		font-variant-numeric: tabular-nums;
	}

	.hp .dim {
		font-size: 1rem;
	}

	.wound {
		font-size: 0.75rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--label);
	}

	.hurt .wound {
		color: var(--red-soft);
	}

	.critical .wound {
		color: var(--red);
	}

	.track {
		height: 6px;
		background: var(--bg-3);
	}

	.bar {
		height: 100%;
		background: var(--bright);
	}

	.hurt .bar {
		background: var(--red-soft);
	}

	.critical .bar {
		background: var(--red);
	}

	.small {
		margin: 0;
		font-size: 0.8rem;
	}

	.section-title {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		font-size: 0.7rem;
		color: var(--label);
		text-shadow: none;
		padding-bottom: 0.5rem;
		border-bottom: 1px solid var(--frame-dim);
		margin-bottom: 0.85rem;
	}

	.section-title::before {
		content: '//';
		color: var(--red);
		font-family: var(--f-mono);
		letter-spacing: 0;
	}

	.dashboard { display: grid; gap: 1.5rem 2rem; max-width: 85rem; }
	.next, .roll-column { min-width: 0; }
	.table-head { margin-bottom: 0.75rem; }
	.table-head .section-title { margin: 0; }
	.table-name { color: var(--bright); overflow-wrap: anywhere; margin: 0.6rem 0 0; }
	.me { margin-bottom: 0.75rem; }
	.resume-actions { display: flex; flex-wrap: wrap; align-items: start; gap: 0.5rem; }
	.resume-actions .open { margin: 0; min-width: 8rem; justify-content: center; }
	.me .primary, .gm-task .primary { background: var(--red); border-color: var(--red); color: var(--ink-on-red); }
	.open.primary:hover, .open.primary:focus-visible, .task-link:hover, .task-link:focus-visible { color: var(--ink-on-red); box-shadow: 0 0 10px var(--red-glow); }
	.runner-switch { flex: 1; min-width: 0; }
	summary, .switch-link { display: inline-flex; align-items: center; min-height: 44px; padding: 0 0.7rem; border: 1px solid var(--frame-dim); font-size: 0.75rem; color: var(--label); cursor: pointer; }
	.runner-switch label { display: grid; gap: 0.4rem; margin-top: 0.5rem; color: var(--label); }
	select { min-height: 44px; width: 100%; min-width: 0; }
	.gm-task { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between; border: 1px solid var(--red); padding: 0.9rem; margin: 0 0 0.75rem; }
	.gm-task > div { min-width: 0; }
	.gm-task h3 { margin: 0.3rem 0 0.5rem; color: var(--bright); }
	.task-link { display: inline-flex; min-height: 44px; align-items: center; padding: 0.5rem 0.75rem; text-decoration: none; }
	.table-tools { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; }
	.table-tools a { display: grid; align-content: center; min-height: 44px; padding: 0.4rem 0; text-decoration: none; overflow-wrap: anywhere; }
	.table-tools a > span:last-child { color: var(--muted); font-size: 0.8rem; }
	.kicker { color: var(--red); font-size: 0.65rem; letter-spacing: 0.1em; }
	@media (min-width: 1000px) { .dashboard { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); } }
</style>
