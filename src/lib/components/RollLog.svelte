<script lang="ts">
	import { sharedRolls, type CampaignRoll } from '#lib/rolls/campaign.svelte.ts';
	import { gm } from '#lib/supabase/gm.svelte.ts';
	import { CAMPAIGN_ROLLS_ALWAYS_VISIBLE, CAMPAIGN_ROLL_LIMIT, GM_HIDDEN_ROLLS } from '#lib/rolls/settings.ts';
	import type { RollEntry } from '#lib/rolls/log.svelte.ts';
	import Panel from '#lib/components/Panel.svelte';
	import { clearRolls, getRolls, isCrit, isFumble } from '#lib/rolls/log.svelte.ts';
	import { readSoundEnabled, writeSoundEnabled } from '#lib/sound/beep.ts';
	import { campaign } from '#lib/campaigns/current.svelte.ts';
	import { discord, postToDiscord, refreshDiscord } from '#lib/discord/api.svelte.ts';

	// Only the last 5 rolls, everywhere: more gets cluttered (owner, #101).
	let { canHide = gm.isGm, campaignId = campaign.id, characterId, limit = 5, secondaryControls = false }: { canHide?: boolean; campaignId?: string | null; characterId?: string; limit?: number; secondaryControls?: boolean } = $props();
	let confirmingClear = $state(false);
	let soundEnabled = $state(false);
	$effect(() => { soundEnabled = readSoundEnabled(); });

	function toggleSound(event: Event): void {
		const requested = (event.currentTarget as HTMLInputElement).checked;
		soundEnabled = writeSoundEnabled(requested) ? requested : readSoundEnabled();
	}
	let campaignView = $state(true);

	// POST on your own shared rolls when the GM has connected Discord (#86).
	$effect(() => {
		if (campaignId && sharedRolls.member && gm.userId) void refreshDiscord(campaignId);
	});
	let posting = $state<string | null>(null);
	let posted = $state<Record<string, string>>({}); // roll id → what happened
	async function post(id: string) {
		if (!campaignId) return;
		posting = id;
		const problem = await postToDiscord(campaignId, 'roll', id);
		posting = null;
		posted[id] = problem ?? 'POSTED';
	}
	const canPost = (entry: RollEntry | CampaignRoll) => discord.enabled && discord.campaignId === campaignId && showingCampaign
		&& 'userId' in entry && entry.userId === gm.userId && !entry.hidden
		&& !sharedRolls.pendingEntries.some((pending) => pending.id === entry.id);
	let showingCampaign = $derived(!!campaignId && campaignView && sharedRolls.member && CAMPAIGN_ROLLS_ALWAYS_VISIBLE);
	let campaignEntries = $derived([
		...sharedRolls.pendingEntries,
		...sharedRolls.entries.filter((entry) => !sharedRolls.pendingEntries.some((pending) => pending.id === entry.id))
	].slice(0, Math.min(CAMPAIGN_ROLL_LIMIT, limit)));
	let entries = $derived<(RollEntry | CampaignRoll)[]>(showingCampaign
		? campaignEntries : getRolls(characterId).slice(0, limit));

	function formatModifier(modifier: number): string {
		return `${modifier >= 0 ? '+' : ''}${modifier}`;
	}

	function formatTime(at: number): string {
		return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function confirmClear(): void {
		clearRolls(characterId);
		confirmingClear = false;
	}
</script>

{#snippet viewControls()}
	{#if campaignId && sharedRolls.member && CAMPAIGN_ROLLS_ALWAYS_VISIBLE}
		<div class="actions">
			<button type="button" aria-pressed={showingCampaign} onclick={() => (campaignView = true)}>CAMPAIGN</button>
			<button type="button" aria-pressed={!showingCampaign} onclick={() => (campaignView = false)}>DEVICE</button>
		</div>
		{#if canHide && GM_HIDDEN_ROLLS}
			<label class="visibility"><input type="checkbox" bind:checked={sharedRolls.hidden} /> HIDE MY NEXT ROLLS (GM ONLY)</label>
		{/if}
	{/if}
{/snippet}

{#snippet clearControls()}
		{#if !showingCampaign}<div class="actions">
			{#if confirmingClear}
				<span class="confirm">CLEAR LOG?</span>
				<button type="button" class="confirm-yes" onclick={confirmClear}>YES</button>
				<button type="button" onclick={() => (confirmingClear = false)}>NO</button>
			{:else}
				<button type="button" onclick={() => (confirmingClear = true)}>CLEAR</button>
			{/if}
		</div>{/if}
{/snippet}

<Panel title="ROLL LOG">
	{#if !secondaryControls}{@render viewControls()}{:else if entries.length}<p class="source">{showingCampaign ? 'CAMPAIGN' : 'DEVICE'} · LATEST RESULT</p>{/if}
	{#if campaignId && gm.userId && sharedRolls.status}<p class="empty" role="status">{sharedRolls.status}</p>{/if}
	{#if campaignId && sharedRolls.rejected}<p class="empty" role="status">{sharedRolls.rejected} roll(s) could not be shared. They remain in the device log.</p>{/if}
	{#if campaignId && sharedRolls.pending}<p class="empty">{sharedRolls.pending} campaign roll(s) waiting to send.</p>{/if}
	{#if entries.length === 0}
		<p class="empty">No rolls yet.</p>
	{:else}
		{#if !secondaryControls}{@render clearControls()}{/if}

		<ol class="rolls">
			{#each entries as entry, index (entry.id)}
				{@const crit = isCrit(entry)}
				{@const fumble = isFumble(entry)}
				<li class:crit class:fumble class:latest={secondaryControls && index === 0} class="flash">
					<div class="main">
						<span class="label">{entry.label}</span>
						{#if 'userId' in entry}<span class="author" title={entry.userId} aria-label={`Rolled by ${entry.userId}`}>{entry.userId === gm.userId ? 'YOU' : (entry.rollerName ?? `PLAYER ${entry.userId.slice(0, 4)}…${entry.userId.slice(-4)}`)}</span>{/if}
						{#if showingCampaign && sharedRolls.pendingEntries.some((pending) => pending.id === entry.id)}<span class="tag">PENDING</span>{/if}
						{#if 'hidden' in entry && entry.hidden}<span class="tag">GM ONLY</span>{/if}
						<span class="kind">{entry.kind}</span>
						{#if crit}<span class="tag">CRIT</span>{/if}
						{#if fumble}<span class="tag">FUMBLE</span>{/if}
					</div>
					<div class="result">
						<span class="dice">[
							{#each entry.result.rolls as die, index}
								<span class:bonus-die={index === 1 && (crit || fumble)}>{die}</span>{index < entry.result.rolls.length - 1 ? ', ' : ''}
							{/each}
						]</span>
						<span class="modifier">{formatModifier(entry.result.modifier)}</span>
						<strong class="total">{entry.result.total}</strong>
						<time datetime={new Date(entry.at).toISOString()}>{formatTime(entry.at)}</time>
					</div>
					{#if canPost(entry)}
						<div class="share">
							{#if posted[entry.id]}<span class="posted" role="status">{posted[entry.id]}</span>{/if}
							{#if posted[entry.id] !== 'POSTED'}
								<button type="button" class="post" disabled={posting !== null} aria-label="Post this roll to Discord"
									onclick={() => post(entry.id)}>{posting === entry.id ? 'POSTING…' : 'POST TO DISCORD'}</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
	<details class="settings"><summary>ROLL LOG SETTINGS</summary><div class="settings-body">
		{#if secondaryControls}{@render viewControls()}{#if entries.length}{@render clearControls()}{/if}{/if}
		<label class="visibility"><input type="checkbox" checked={soundEnabled} onchange={toggleSound} /> SOUND EFFECTS</label>
	</div></details>
</Panel>

<style>
	.share { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; margin-top: 0.3rem; }
	.post { font-size: 0.65rem; letter-spacing: 0.08em; }
	.posted { color: var(--muted); font-size: 0.7rem; }
	.source { color: var(--label); font-size: 0.7rem; letter-spacing: 0.1em; margin: 0 0 0.6rem; }
	.latest { border-left: 2px solid var(--bright); padding: 0.8rem; }
	.latest .total { font-size: 2.25rem; }
	.settings { margin-top: 0.75rem; border-top: 1px solid var(--frame-dim); }
	.settings summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; color: var(--label); font-size: 0.7rem; letter-spacing: 0.1em; }
	.settings-body { padding: 0.5rem 0; }
	.settings .actions { flex-wrap: wrap; justify-content: flex-start; margin: 0.4rem 0; }

	.visibility { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; color: var(--muted); font-size: 0.75rem; cursor: pointer; }
	.actions { display: flex; justify-content: flex-end; align-items: center; gap: 0.4rem; margin: -0.15rem 0 0.7rem; }
	button { min-height: 44px; padding: 0.35rem 0.7rem; font-size: 0.8rem; }
	.confirm { color: var(--red-soft); font-size: 0.8rem; }
	.confirm-yes { color: var(--red-soft); border-color: var(--red-dim); }
	.empty { color: var(--muted); margin: 0; }
	.rolls { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
	li { border-left: 2px solid var(--frame-dim); background: var(--bg-2); padding: 0.5rem 0.55rem; }
	.main, .result { display: flex; align-items: center; gap: 0.55rem; min-width: 0; }
	.main { flex-wrap: wrap; margin-bottom: 0.2rem; }
	.label { color: var(--label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.author { max-width: 100%; overflow-wrap: anywhere; color: var(--muted); font-size: 0.75rem; }
	.kind, time { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; }
	.kind { margin-left: auto; }
	.dice, .modifier { color: var(--value); }
	.dice { overflow-wrap: anywhere; min-width: 0; }
	.modifier { color: var(--label); }
	.total { margin-left: auto; color: var(--value); font-family: var(--f-text); font-size: 1.55rem; line-height: 1; }
	time { min-width: 3.4em; text-align: right; }
	.tag { color: var(--ink-on-red); background: var(--red); padding: 0.05rem 0.28rem; font-size: 0.65rem; font-weight: 700; }
	.crit { border-left-color: var(--bright); }
	.crit .tag { color: var(--bg-0); background: var(--bright); }
	.crit .total { color: var(--bright); }
	.fumble { border-left-color: var(--red); }
	.fumble .total { color: var(--red-soft); }
	.bonus-die { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.18em; }
	.flash { animation: flash 750ms ease-out; }
	@keyframes flash { from { background: var(--bg-3); box-shadow: inset 0 0 16px var(--bright-glow); } to { background: var(--bg-2); box-shadow: none; } }
	@media (prefers-reduced-motion: reduce) { .flash { animation: none; } }
</style>
