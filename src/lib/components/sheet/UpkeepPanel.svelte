<script lang="ts">
	import { campaignPath } from '#lib/campaigns/paths.ts';
	// Cash on hand and monthly living costs (#79). The player names and prices
	// each cost; PAY A MONTH takes the total out of cash and moves the due date on.
	import Panel from '#lib/components/Panel.svelte';
	import { onOtherClock } from '#lib/calendar/rent-clock.ts';
	import {
		changeCash,
		costProblem,
		dueStatus,
		isDate,
		MAX_LABEL,
		monthlyTotal,
		needsReminder,
		payMonth,
		type MoneyResult,
		type Upkeep
	} from '#lib/rulesets/red/upkeep.ts';

	let {
		campaignId,
		eb,
		upkeep,
		today,
		gameDay,
		clockKnown = true,
		freshToday,
		onchange
	}: {
		campaignId: string | null;
		eb: number;
		upkeep: Upkeep;
		today: string; // YYYY-MM-DD
		/** Set when `today` is the campaign's game date: rent runs on game time. */
		gameDay?: number;
		/** False while the sheet still doesn't know which clock rent runs on. */
		clockKnown?: boolean;
		/** Re-check today right before a dated change: the GM may have moved the game date. */
		freshToday?: () => Promise<string | null>;
		onchange: (change: { eb: number; upkeep: Upkeep }) => void;
	} = $props();

	let amount = $state<number | null>(null);
	let note = $state('');
	let label = $state('');
	let monthly = $state<number | null>(null);
	let message = $state('');

	const total = $derived(monthlyTotal(upkeep));
	const status = $derived(dueStatus(upkeep, today));
	const remind = $derived(needsReminder(status));
	const recent = $derived(upkeep.log.slice(-5).reverse());
	const otherClock = $derived(onOtherClock(upkeep.paidUntil, today));

	function apply(result: MoneyResult, done: string) {
		if (!result.ok) {
			message = result.reason;
			return false;
		}
		message = done;
		onchange({ eb: result.eb, upkeep: result.upkeep });
		return true;
	}

	let checking = $state(false);
	const waiting = $derived(checking || !clockKnown);

	/** The date a money change is logged on, checked fresh; null if it can't be known. */
	async function dateNow(): Promise<string | null> {
		if (!freshToday) return clockKnown ? today : null;
		checking = true;
		try {
			return await freshToday();
		} finally {
			checking = false;
		}
	}

	async function cash(sign: 1 | -1) {
		const n = (amount ?? 0) * sign;
		const on = await dateNow();
		if (!on) {
			message = NO_CLOCK;
			return;
		}
		if (apply(changeCash(eb, upkeep, n, note, on), `${n > 0 ? '+' : '−'}${Math.abs(n)} eb.`)) {
			amount = null;
			note = '';
		}
	}

	async function pay() {
		const on = await dateNow();
		if (!on) {
			message = NO_CLOCK;
			return;
		}
		apply(payMonth(eb, upkeep, on), `Paid ${total} eb.`);
	}

	const NO_CLOCK = "Can't reach the campaign's game date yet. Try again when you're online.";

	function addCost() {
		const problem = costProblem(label, monthly, upkeep.costs.length);
		if (problem) {
			message = problem;
			return;
		}
		const cost = { id: crypto.randomUUID(), label: label.trim(), monthly: monthly! };
		onchange({ eb, upkeep: { ...upkeep, costs: [...upkeep.costs, cost] } });
		message = `Added ${cost.label}.`;
		label = '';
		monthly = null;
	}

	function removeCost(id: string) {
		onchange({ eb, upkeep: { ...upkeep, costs: upkeep.costs.filter((c) => c.id !== id) } });
	}

	function setPaidUntil(value: string) {
		onchange({ eb, upkeep: { ...upkeep, paidUntil: isDate(value) ? value : null } });
	}

	const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);
</script>

<Panel title="MONEY & RENT">
	<div class="balance">
		<span class="eb" data-testid="eb">{eb}</span><span class="unit">EB ON HAND</span>
	</div>

	{#if remind}
		<p class="due" role="status">
			{#if status.kind === 'due'}
				{status.days === 0 ? 'RENT DUE TODAY' : `RENT OVERDUE · ${status.days} DAY${status.days === 1 ? '' : 'S'}`}
			{:else if status.kind === 'paid'}
				RENT DUE IN {status.days} DAY{status.days === 1 ? '' : 'S'}
			{/if}
			· {total} EB
		</p>
	{/if}

	<div class="cash">
		<input type="number" inputmode="numeric" min="1" placeholder="eb" aria-label="Amount of eb" bind:value={amount} />
		<input type="text" maxlength={MAX_LABEL} placeholder="What for? (optional)" aria-label="Note" bind:value={note} />
		<button type="button" class="gain" disabled={waiting || !amount || amount < 1} onclick={() => cash(1)}>GAIN</button>
		<button type="button" disabled={waiting || !amount || amount < 1} onclick={() => cash(-1)}>SPEND</button>
	</div>

	<h3>EACH MONTH</h3>
	{#if upkeep.costs.length}
		<ul class="costs">
			{#each upkeep.costs as c (c.id)}
				<li>
					<span class="label">{c.label}</span>
					<span class="value">{c.monthly} eb</span>
					<button type="button" class="remove" aria-label={`Remove ${c.label}`} onclick={() => removeCost(c.id)}>✕</button>
				</li>
			{/each}
		</ul>
		<p class="total">TOTAL <span class="value">{total} eb / month</span></p>
	{:else}
		<p class="dim">Add housing, lifestyle or anything else you pay monthly.</p>
	{/if}
	<div class="add">
		<input type="text" maxlength={MAX_LABEL} placeholder="e.g. Rent" aria-label="Monthly cost name" bind:value={label} />
		<input type="number" inputmode="numeric" min="0" placeholder="eb" aria-label="eb per month" bind:value={monthly} />
		<button type="button" onclick={addCost}>ADD</button>
	</div>

	{#if total > 0}
		<h3>PAID UNTIL</h3>
		<div class="row">
			<input
				type="date"
				aria-label="Paid until"
				value={upkeep.paidUntil ?? ''}
				onchange={(e) => setPaidUntil(e.currentTarget.value)}
			/>
			<button type="button" class="gain" disabled={waiting || total > eb} onclick={pay}>PAY A MONTH · {total}</button>
		</div>
		<p class="dim clock">{!clockKnown ? "Checking the campaign's game date…" : gameDay ? `Rent runs on game time: Day ${gameDay}, ${today}.` : `Rent runs on real dates: today is ${today}.`}</p>
		{#if otherClock}<p class="dim">Paid until looks like it was set on the other clock. Set it again if rent shows the wrong state.</p>{/if}
		{#if status.kind === 'unset'}<p class="dim">Paying now covers a month from today.</p>{/if}
		{#if total > eb}<p class="dim">Needs {total} eb. You have {eb}.</p>{/if}
	{/if}

	{#if message}<p class="message" aria-live="polite">{message}</p>{/if}

	{#if recent.length}
		<h3>RECENT</h3>
		<ul class="log">
			{#each recent as entry, i (i)}
				<li>
					<span class="dim">{entry.date}</span>
					<span class="label">{entry.note}</span>
					<span class={entry.amount > 0 ? 'value up' : 'value'}>{signed(entry.amount)}</span>
				</li>
			{/each}
		</ul>
	{/if}
	{#if campaignId}<p class="stash-link"><a href={campaignPath(campaignId, 'stash')}>PARTY STASH →</a></p>{/if}
</Panel>

<style>
	.stash-link { margin: 0.75rem 0 0; font-size: 0.8rem; }
	.balance {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		margin-bottom: 0.5rem;
	}

	.eb {
		font-size: 2.2rem;
		line-height: 1;
		color: var(--bright);
		text-shadow: 0 0 12px var(--bright-glow);
	}

	.unit,
	h3 {
		font-family: var(--f-label);
		letter-spacing: 0.12em;
		color: var(--label);
	}

	.unit {
		font-size: 0.7rem;
	}

	h3 {
		margin: 1rem 0 0.4rem;
		font-size: 0.6rem;
	}

	.due {
		margin: 0 0 0.75rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--red);
		color: var(--red);
		font-family: var(--f-label);
		font-size: 0.75rem;
		letter-spacing: 0.08em;
	}

	.cash,
	.add {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 0.4rem;
	}

	.add {
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto;
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.4rem;
		align-items: center;
	}

	button,
	input {
		min-height: 44px;
	}

	input {
		width: 100%;
		min-width: 0;
	}

	.gain {
		color: var(--bright);
		border-color: var(--bright-dim);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.costs li,
	.log li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: 0.5rem;
		align-items: center;
		border-bottom: 1px solid var(--frame-dim);
	}

	.log li {
		grid-template-columns: auto minmax(0, 1fr) auto;
		min-height: 32px;
	}

	.label {
		overflow-wrap: anywhere;
		color: var(--label);
	}

	.value {
		color: var(--value);
	}

	.up {
		color: var(--bright);
	}

	.remove {
		min-width: 44px;
		background: none;
		border: none;
		color: var(--muted);
		cursor: pointer;
	}

	.total {
		margin: 0.4rem 0;
		text-align: right;
		font-family: var(--f-label);
		font-size: 0.65rem;
		letter-spacing: 0.1em;
		color: var(--label);
	}

	.message {
		margin: 0.75rem 0 0;
		color: var(--bright);
	}

	.dim {
		color: var(--muted);
		margin: 0.4rem 0 0;
	}

	.log .dim {
		margin: 0;
		font-size: 0.8rem;
	}
</style>
