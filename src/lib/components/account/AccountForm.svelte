<script module lang="ts">
	export type AccountMode = 'sign-in' | 'create' | 'forgot' | 'sent' | 'confirm';

	const RESEND_WAIT = 60; // seconds; Supabase refuses repeats sooner than this anyway
</script>

<script lang="ts">
	// Log in, create an account, or ask for a password-reset email. Used on the
	// login page (#206) and the join page. LOG IN and CREATE ACCOUNT are tabs;
	// Forgot, its "check your email" screen, and "confirm your email" after
	// sign-up have none, and link back.
	import { untrack } from 'svelte';
	import { requestPasswordReset, resendConfirmation, signIn, signUp } from '#lib/supabase/gm.svelte.ts';

	// mode and denied are bindable so the login page can title itself and show
	// its readout; the join page leaves them alone.
	let { mode = $bindable('sign-in'), denied = $bindable(false) }: { mode?: AccountMode; denied?: boolean } = $props();

	// Unique per form, so the labels and tabs point at the right elements.
	const id = $props.id();
	const creating = $derived(mode === 'create');
	const tabbed = $derived(mode === 'sign-in' || mode === 'create');
	let email = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state('');
	// The address a reset or confirmation was sent for: kept with its request, so
	// the next screen names it even if the box changed meanwhile.
	let sentTo = $state('');
	// Sign-in said the email isn't confirmed yet: offer to send the link again.
	let unconfirmed = $state(false);
	let resendWait = $state(0); // seconds until "Send it again" works
	let resent = $state(false);

	// The confirmation link comes back to the invite you started from, so it still
	// joins once you're confirmed; anywhere else, Home.
	const returnPath = () => (location.pathname.startsWith('/join/') ? location.pathname : '/');

	$effect(() => {
		if (resendWait <= 0) return;
		const timer = setTimeout(() => resendWait--, 1000);
		return () => clearTimeout(timer);
	});

	async function resend() {
		if (busy || resendWait > 0) return;
		busy = true;
		const failed = await resendConfirmation(sentTo, returnPath());
		busy = false;
		error = failed ?? '';
		resent = !failed;
		if (!failed) resendWait = RESEND_WAIT;
	}

	// From the LOG IN error: send the confirmation again for the address typed.
	async function confirmFromSignIn() {
		sentTo = email.trim();
		switchTo('confirm');
		await resend();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		if (mode === 'forgot') {
			const requested = email.trim();
			const failed = await requestPasswordReset(requested);
			busy = false;
			if (mode !== 'forgot') return; // left Forgot while it was sending
			error = failed ?? '';
			if (!failed) {
				sentTo = requested;
				switchTo('sent');
			}
			return;
		}
		const submitted = email.trim();
		if (creating) {
			const result = await signUp(submitted, password, returnPath());
			busy = false;
			if (mode !== 'create') return;
			error = result.error ?? '';
			if (result.needsConfirm) {
				sentTo = submitted;
				resendWait = RESEND_WAIT; // the first email has just gone
				switchTo('confirm');
			}
			return;
		}
		const result = await signIn(submitted, password);
		busy = false;
		if (mode !== 'sign-in') return;
		error = result.error ?? '';
		unconfirmed = result.unconfirmed;
		denied = !!error && !unconfirmed;
	}

	function switchTo(next: AccountMode) {
		mode = next;
	}

	// Whatever changes the form (a tab, the Forgot link, or the page following the
	// URL on Back/Forward), start it clean: no old error, DENIED or password.
	$effect(() => {
		void mode;
		untrack(() => {
			error = '';
			denied = false;
			password = '';
			unconfirmed = false;
			resent = false;
		});
	});

	// Arrow keys move between the two tabs, as in any tab list.
	function tabKeys(event: KeyboardEvent) {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		const next = mode === 'create' ? 'sign-in' : 'create';
		switchTo(next);
		document.getElementById(`${id}-tab-${next}`)?.focus();
	}
</script>

<div class="account-form">
{#if tabbed}
	<div class="tabs" role="tablist" aria-label="Account" tabindex="-1" onkeydown={tabKeys}>
		{#each [['sign-in', 'LOG IN'], ['create', 'CREATE ACCOUNT']] as const as [tab, label] (tab)}
			<button
				type="button"
				role="tab"
				id="{id}-tab-{tab}"
				aria-selected={mode === tab}
				aria-controls="{id}-form"
				tabindex={mode === tab ? 0 : -1}
				onclick={() => switchTo(tab)}>{label}</button
			>
		{/each}
	</div>
{/if}

{#if mode === 'confirm'}
	<!-- Supabase answers sign-up the same way for an address that already has an
	     account, so this mustn't say the account is new. -->
	<p class="ok" role="status">We sent a confirmation link to <strong>{sentTo}</strong>. Open it to finish signing up.</p>
	<p class="hint">Already have an account with this email? Log in instead. No email after a few minutes? Check your spam folder, or send it again.</p>
	{#if resent}<p class="ok" aria-live="polite">Sent again.</p>{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
{:else if mode === 'sent'}
	<!-- The same words whether or not the address has an account. -->
	<p class="ok" role="status">If <strong>{sentTo}</strong> has an account, a reset link is on its way. It works once, for an hour.</p>
	<p class="hint">Nothing after a few minutes? Check your spam folder, or try again.</p>
{:else}
	<form
		id="{id}-form"
		role={tabbed ? 'tabpanel' : undefined}
		aria-labelledby={tabbed ? `${id}-tab-${mode}` : undefined}
		onsubmit={submit}
	>
		<div class="field">
			<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-email">Email</label>
			<input
				id="{id}-email"
				type="email"
				autocomplete="email"
				required
				placeholder="you@example.com"
				readonly={busy}
				aria-invalid={denied || undefined}
				bind:value={email}
			/>
		</div>
		{#if tabbed}
			<div class="field">
				<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-password">Password</label>
				<input
					id="{id}-password"
					type="password"
					autocomplete={creating ? 'new-password' : 'current-password'}
					required
					minlength={creating ? 8 : undefined}
					placeholder={creating ? '8+ characters' : ''}
					aria-invalid={denied || undefined}
					bind:value={password}
				/>
			</div>
		{/if}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		{#if unconfirmed}
			<button type="button" class="link" disabled={busy} onclick={confirmFromSignIn}>Send the confirmation email again</button>
		{/if}
		{#if creating}<p class="hint">Keep this password safe. If you forget it, you can reset it by email.</p>{/if}
		{#if mode === 'forgot'}<p class="hint">We'll email you a link to choose a new password.</p>{/if}
		<button type="submit" class="submit" disabled={busy}>
			{mode === 'create' ? 'CREATE ACCOUNT' : mode === 'forgot' ? 'SEND RESET LINK' : 'LOG IN'}
		</button>
	</form>
{/if}

<p class="links">
	{#if mode === 'sign-in'}
		<button type="button" class="link" onclick={() => switchTo('forgot')}>Forgot password?</button>
	{:else if mode === 'forgot'}
		<button type="button" class="link" disabled={busy} onclick={() => switchTo('sign-in')}>← Back to log in</button>
	{:else if mode === 'confirm'}
		<button type="button" class="link" disabled={busy || resendWait > 0} onclick={resend}>
			{resendWait > 0 ? `Send it again (${resendWait}s)` : 'Send it again'}
		</button>
		<button type="button" class="link" onclick={() => switchTo('sign-in')}>← Back to log in</button>
	{:else if mode === 'sent'}
		<button type="button" class="link" onclick={() => switchTo('sign-in')}>← Back to log in</button>
		<button type="button" class="link" onclick={() => switchTo('forgot')}>Try again</button>
	{/if}
</p>
</div>

<style>
	.account-form {
		display: grid;
		gap: 0.65rem;
	}

	.tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 1px solid var(--frame-dim);
	}

	.tabs button {
		min-height: 44px;
		padding: 0.25rem 0.5rem;
		background: none;
		border: none;
		color: var(--muted);
		font: 400 0.68rem var(--f-label);
		letter-spacing: 0.07em;
		cursor: pointer;
	}

	.tabs button[aria-selected='true'] {
		color: var(--bright);
		background: var(--bg-3);
		box-shadow: inset 0 -2px var(--red);
	}

	.tabs button:focus-visible {
		outline: 2px dashed var(--bright);
		outline-offset: -4px;
	}

	form {
		display: grid;
		gap: 0.65rem;
		margin: 0;
	}

	/* The red > prompt sits beside the label, not in it, so it isn't read out. */
	.field {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 0.45rem;
		align-items: baseline;
	}

	.field input {
		grid-column: 1 / -1;
	}

	.prompt {
		font: 0.72rem var(--f-mono);
		color: var(--red);
	}

	/* Written in sentence case so screen readers say the words, shown in capitals. */
	label {
		font: 0.72rem var(--f-mono);
		color: var(--label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}


	input {
		width: 100%;
		min-width: 0;
		min-height: 44px;
		padding: 0 0.7rem;
		background: var(--bg-1);
		border: 1px solid var(--frame-dim);
		color: var(--value);
		font: 1rem var(--f-mono);
		caret-color: var(--red);
	}

	input::placeholder {
		color: var(--faint);
	}

	input:focus {
		outline: none;
		border-color: var(--red);
		box-shadow:
			0 0 0 1px var(--red),
			0 0 14px -4px var(--red-glow);
	}

	input[aria-invalid='true'] {
		border-color: var(--red-soft);
	}

	.submit {
		min-height: 44px;
		background: var(--red);
		border: 1px solid var(--red);
		color: var(--ink-on-red);
		font: 400 0.75rem var(--f-label);
		letter-spacing: 0.07em;
		cursor: pointer;
	}

	.submit:disabled {
		opacity: 0.6;
		cursor: progress;
	}

	.submit:focus-visible {
		outline: 2px dashed var(--bright);
		outline-offset: 2px;
	}

	.hint {
		margin: 0;
		color: var(--muted);
		font: 500 0.95rem/1.35 var(--f-text);
	}

	.error {
		margin: 0;
		color: var(--red-soft);
		font: 0.8rem var(--f-mono);
	}

	.error::before {
		content: '! ';
	}

	.ok {
		margin: 0;
		color: var(--bright);
	}

	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 0 1.1rem;
		margin: 0;
	}

	.link {
		min-height: 44px;
		padding: 0;
		background: none;
		border: none;
		color: var(--label);
		font: 0.78rem var(--f-mono);
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}

	.link:disabled {
		color: var(--muted);
		cursor: default;
	}

	.ok strong {
		color: var(--value);
		overflow-wrap: anywhere;
	}
</style>
