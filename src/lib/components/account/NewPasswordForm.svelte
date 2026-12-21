<script lang="ts">
	// Choose a new password, typed twice. Used on /account/reset after a reset
	// email's link signed you in (#206). The page decides what happens on success.
	import { changePassword } from '#lib/supabase/gm.svelte.ts';

	let { onsaved }: { onsaved: () => void } = $props();

	const id = $props.id();
	let password = $state('');
	let again = $state('');
	let busy = $state(false);
	let error = $state('');

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (password !== again) {
			error = "The two passwords don't match.";
			return;
		}
		busy = true;
		error = (await changePassword(password)) ?? '';
		busy = false;
		if (!error) onsaved();
	}
</script>

<form onsubmit={submit}>
	<div class="field">
		<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-new">New password</label>
		<input id="{id}-new" type="password" autocomplete="new-password" required minlength="8" placeholder="8+ characters" aria-invalid={!!error || undefined} bind:value={password} />
	</div>
	<div class="field">
		<span class="prompt" aria-hidden="true">&gt;</span><label for="{id}-again">Type it again</label>
		<input id="{id}-again" type="password" autocomplete="new-password" required minlength="8" aria-invalid={!!error || undefined} bind:value={again} />
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<button type="submit" class="submit" disabled={busy}>SAVE NEW PASSWORD</button>
</form>

<style>
	/* Same look as AccountForm's fields. */
	form {
		display: grid;
		gap: 0.65rem;
		margin: 0;
	}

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

	.error {
		margin: 0;
		color: var(--red-soft);
		font: 0.8rem var(--f-mono);
	}

	.error::before {
		content: '! ';
	}
</style>
