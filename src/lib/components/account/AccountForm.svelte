<script module lang="ts">
	export type AccountMode = 'sign-in' | 'create' | 'reset';
</script>

<script lang="ts">
	// Log in, create an account, or reset a password with a GM's code. Used on
	// the login page (#206) and the join page. LOG IN and CREATE ACCOUNT are tabs;
	// the reset form has none, and links back.
	import { untrack } from 'svelte';
	import { sendMagicLink, signIn, signUp } from '#lib/supabase/gm.svelte.ts';
	import { resetPassword } from '#lib/supabase/reset.ts';

	// emailLink: the admin-only fallback. Supabase's built-in email can only reach
	// the project's team, so players never see this option (#65).
	// mode and denied are bindable so the login page can title itself and show
	// its readout; the join page leaves them alone.
	let {
		emailLink = false,
		mode = $bindable('sign-in'),
		denied = $bindable(false)
	}: { emailLink?: boolean; mode?: AccountMode; denied?: boolean } = $props();

	// Unique per form, so the labels and tabs point at the right elements.
	const id = $props.id();
	const creating = $derived(mode === 'create');
	let email = $state('');
	let password = $state('');
	let code = $state('');
	let busy = $state(false);
	let error = $state('');
	let sent = $state(false);

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		if (mode === 'reset') error = (await resetPassword(email, code, password)) ?? '';
		else error = (await (creating ? signUp : signIn)(email, password)) ?? '';
		denied = mode === 'sign-in' && !!error;
		busy = false;
	}

	function switchTo(next: AccountMode) {
		mode = next;
	}

	// Whatever changes the form (a tab, the reset link, or the page following the
	// URL on Back/Forward), start it clean: no old error, DENIED or password.
	$effect(() => {
		void mode;
		untrack(() => {
			error = '';
			denied = false;
			password = '';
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

	async function sendLink() {
		if (!email.trim()) {
			error = 'Enter your email first.';
			return;
		}
		busy = true;
		error = (await sendMagicLink(email)) ?? '';
		sent = !error;
		busy = false;
	}
</script>

<div class="account-form">
{#if mode !== 'reset'}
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

<form
	id="{id}-form"
	role={mode === 'reset' ? undefined : 'tabpanel'}
	aria-labelledby={mode === 'reset' ? undefined : `${id}-tab-${mode}`}
	onsubmit={submit}
>
	<div class="field">
		<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-email">Email</label>
		<input id="{id}-email" type="email" autocomplete="email" required placeholder="you@example.com" aria-invalid={denied || undefined} bind:value={email} />
	</div>
	{#if mode === 'reset'}
		<div class="field">
			<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-code">Reset code</label>
			<input
				id="{id}-code"
				autocomplete="one-time-code"
				autocapitalize="characters"
				spellcheck="false"
				required
				placeholder="3F9A-0C21-B7E4"
				bind:value={code}
			/>
		</div>
	{/if}
	<div class="field">
		<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-password">{mode === 'reset' ? 'New password' : 'Password'}</label>
		<input
			id="{id}-password"
			type="password"
			autocomplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
			required
			minlength={mode === 'sign-in' ? undefined : 8}
			placeholder={mode === 'sign-in' ? '' : '8+ characters'}
			aria-invalid={denied || undefined}
			bind:value={password}
		/>
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if creating}<p class="hint">Keep this password safe. If you forget it, your GM can give you a reset code.</p>{/if}
	{#if mode === 'reset'}<p class="hint">Ask your GM for a reset code. It works once, for 30 minutes.</p>{/if}
	<button type="submit" class="submit" disabled={busy}>
		{mode === 'create' ? 'CREATE ACCOUNT' : mode === 'reset' ? 'SET NEW PASSWORD' : 'LOG IN'}
	</button>
</form>

{#if sent}<p class="ok" aria-live="polite">Link sent. Open the email on this device to sign in.</p>{/if}

<p class="links">
	{#if mode === 'sign-in'}
		<button type="button" class="link" onclick={() => switchTo('reset')}>Forgot password?</button>
	{:else if mode === 'reset'}
		<button type="button" class="link" onclick={() => switchTo('sign-in')}>← Back to log in</button>
	{/if}
	{#if emailLink}<button type="button" class="link quiet" disabled={busy} onclick={sendLink}>Admin: email me a link</button>{/if}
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

	.link.quiet {
		color: var(--muted);
	}
</style>
