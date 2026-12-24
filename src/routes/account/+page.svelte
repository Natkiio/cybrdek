<script lang="ts">
	// Your account (#109). Signed out: the login page on the moon backdrop (#206),
	// to log in or make an account. There's one kind of account: you're the GM of
	// the campaigns you create and a player in the ones you join. Signed in:
	// settings and sign-out.
	import { page } from '$app/state';
	import AccountForm, { type AccountMode } from '#lib/components/account/AccountForm.svelte';
	import MoonStage from '#lib/components/MoonStage.svelte';
	import Panel from '#lib/components/Panel.svelte';
	import { myRole, type CampaignRole } from '#lib/campaigns/api.ts';
	import { campaign, VOYAGE_CITY_ID } from '#lib/campaigns/current.svelte.ts';
	import { changePassword, gm, signOut } from '#lib/supabase/gm.svelte.ts';

	const start = $derived<AccountMode>(
		page.url.searchParams.has('new') ? 'create' : page.url.searchParams.has('forgot') ? 'forgot' : 'sign-in'
	);
	let mode = $state<AccountMode>('sign-in');
	let denied = $state(false);
	// The splash's CREATE ACCOUNT opens /account?new; LOG IN and the bar open /account;
	// an expired reset link sends you to /account?forgot.
	$effect(() => {
		mode = start;
	});

	// What the login panel says for each form: the readout, title and intro.
	const SCREENS = {
		'sign-in': { read: ['AUTH REQUEST', 'OPEN'], title: 'Log in', lede: 'Welcome back. Your characters and campaigns are waiting.' },
		create: {
			read: ['NEW OPERATOR', 'REGISTER'],
			title: 'Create your account',
			lede: "One account for everything: your characters, your friends' campaigns, and the ones you run as GM."
		},
		forgot: {
			read: ['CREDENTIAL RESET', 'OPEN'],
			title: 'Reset your password',
			lede: "Forgotten it? Enter your email and we'll send you a link to choose a new one."
		},
		sent: { read: ['RESET LINK', 'SENT'], title: 'Check your email', lede: 'Open the link in the email to choose a new password.' },
		confirm: { read: ['NEW OPERATOR', 'PENDING'], title: 'Confirm your email', lede: 'One more step: open the link we emailed you to finish signing up.' }
	} as const;
	const AWAITING: Record<AccountMode, string> = {
		'sign-in': 'AWAITING OPERATOR',
		create: 'AWAITING OPERATOR',
		forgot: 'AWAITING ADDRESS',
		sent: 'AWAITING LINK',
		confirm: 'AWAITING CONFIRMATION'
	};
	const screen = $derived(SCREENS[mode]);
	const dots = (label: string) => ` ${'.'.repeat(Math.max(3, 26 - label.length))} `;

	let password = $state('');
	let saved = $state(false);
	let error = $state('');
	let role = $state<CampaignRole | null | 'unknown' | undefined>(undefined); // undefined: still checking

	$effect(() => {
		const userId = gm.userId;
		const id = campaign.id;
		void gm.isGm; // re-check when GM mode changes
		role = undefined;
		if (!userId) return;
		let stale = false;
		void myRole(id, userId).then((found) => {
			if (!stale) role = found;
		});
		return () => (stale = true);
	});

	async function save(event: SubmitEvent) {
		event.preventDefault();
		error = (await changePassword(password)) ?? '';
		saved = !error;
		if (saved) password = '';
	}
</script>

<svelte:head>
	<title>{gm.email ? 'ACCOUNT' : screen.title.toUpperCase()} // CYBRDEK</title>
</svelte:head>

{#if !gm.session}
	<!-- Not known yet whether anyone is signed in: show nothing rather than the
	     wrong page, and keep the footer hidden meanwhile (#202, #204). -->
	<div class="splash-wait" aria-hidden="true"></div>
{:else if !gm.email}
	<MoonStage labelledby="login-title">
		<div class="login" class:tabbed={mode === 'sign-in' || mode === 'create'}>
			<div class="readout" aria-hidden="true">
				<span>&gt; LINK THE NET .............. OK</span>
				{#if denied}
					<span>&gt; AUTH REQUEST{dots('AUTH REQUEST')}<span class="denied">DENIED</span></span>
					<span>&gt; RETRY<span class="cursor">_</span></span>
				{:else}
					<span>&gt; {screen.read[0]}{dots(screen.read[0])}{screen.read[1]}</span>
					<span>&gt; {AWAITING[mode]}<span class="cursor">_</span></span>
				{/if}
			</div>
			<h1 id="login-title">{screen.title}</h1>
			<p class="lede">{screen.lede}</p>
			<AccountForm bind:mode bind:denied />
		</div>
	</MoonStage>
{:else if !gm.ready}
	<h1>ACCOUNT</h1>
	<Panel title="SESSION"><p class="dim">CHECKING…</p></Panel>
{:else if gm.email}
	<h1>ACCOUNT</h1>
	<Panel title="SIGNED IN">
		<p>Signed in as <strong>{gm.email}</strong></p>
		<p class="role" aria-live="polite">
			{#if gm.isGm || role === 'gm'}
				<span class="ok">You're the GM of {campaign.name}.</span> You can manage it, its players and its content.
			{:else if role === 'player'}
				You play in <strong>{campaign.name}</strong>.
			{:else if role === 'unknown'}
				<span class="dim">Couldn't check your role in {campaign.name}. Check your connection.</span>
			{:else if role === null}
				<span class="dim">
					You're looking at {campaign.name}{campaign.id === VOYAGE_CITY_ID ? ', the public demo campaign' : ''}, but you're not in it.
				</span>
			{:else}
				<span class="dim">Checking your role in {campaign.name}…</span>
			{/if}
		</p>
		<p><a class="action-link" href="/campaigns">YOUR CAMPAIGNS →</a> <span class="dim">Create one to run it as its GM, or join one with an invite link.</span></p>
		<p><button type="button" onclick={signOut}>SIGN OUT</button></p>
	</Panel>

	<Panel title="PASSWORD">
		<form onsubmit={save}>
			<input
				type="password"
				autocomplete="new-password"
				required
				minlength="8"
				placeholder="New password (8+ characters)"
				aria-label="New password"
				bind:value={password}
			/>
			<button type="submit">SET PASSWORD</button>
		</form>
		{#if saved}<p class="ok" aria-live="polite">Password saved.</p>{/if}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</Panel>
{/if}

<style>
	.login {
		display: grid;
		gap: 0.7rem;
	}

	.readout {
		display: grid;
		gap: 2px;
		font: 0.8rem var(--f-mono);
		color: var(--muted);
	}

	.denied {
		color: var(--red-soft);
	}

	.cursor {
		color: var(--red);
	}

	.login h1 {
		margin: 0;
		font: 400 clamp(1rem, 2.2vw, 1.3rem) / 1.3 var(--f-label);
		color: var(--bright);
	}

	.lede {
		margin: 0;
		color: var(--muted);
		font: 500 1rem/1.4 var(--f-text);
	}

	/* Phones: on the LOG IN / CREATE tabs the intro gives way to the moon. Forgot
	   and Sent keep it, because there it carries the instructions. */
	@media (max-width: 759px) {
		.tabbed .lede {
			display: none;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.cursor {
			animation: blink 1s steps(1) infinite;
		}
	}

	@keyframes blink {
		50% {
			opacity: 0;
		}
	}

	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.4rem;
	}

	input,
	button {
		min-height: 44px;
	}

	input {
		width: 100%;
		min-width: 0;
	}

	strong {
		color: var(--value);
	}

	.ok {
		color: var(--bright);
	}

	.dim {
		color: var(--muted);
	}

	.error {
		color: var(--red);
	}
</style>
