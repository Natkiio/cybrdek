<script lang="ts">
	// Where a reset email's link lands (#206). The link has already signed you in
	// (gm.svelte.ts notes that it was a reset), so this page only asks for the new
	// password, then sends you Home. Every other way of arriving gets told why
	// there's nothing to do here, and where to go instead.
	import { goto } from '$app/navigation';
	import MoonStage from '#lib/components/MoonStage.svelte';
	import NewPasswordForm from '#lib/components/account/NewPasswordForm.svelte';
	import { clearRecovery, gm } from '#lib/supabase/gm.svelte.ts';

	// An expired or already-used link comes back with an error in the URL instead
	// of a session. Read it as the page starts, before anything tidies the URL.
	const linkError = typeof location === 'undefined' ? false : /error(_code)?=/.test(location.hash + location.search);

	async function saved() {
		clearRecovery();
		await goto('/');
	}

	const screen = $derived(
		gm.recovering
			? { title: 'Choose a new password', read: 'NEW CREDENTIAL', lede: `For ${gm.email}. Pick something you haven't used here before.` }
			: gm.email
				? { title: 'Nothing to reset', read: 'NO RESET LINK', lede: `You're signed in as ${gm.email}. Change your password from your account instead.` }
				: linkError
					? { title: 'This link has expired', read: 'LINK EXPIRED', lede: 'Reset links work once, for an hour. Ask for a new one.' }
					: { title: 'Open your reset link', read: 'NO RESET LINK', lede: 'This page is for the link in your password-reset email. Ask for one if you need it.' }
	);
	const dots = (label: string) => ` ${'.'.repeat(Math.max(3, 26 - label.length))} `;
</script>

<svelte:head>
	<title>{screen.title.toUpperCase()} // CYBRDEK</title>
</svelte:head>

{#if !gm.session}
	<!-- Not known yet who the link signed in: show nothing rather than the wrong screen. -->
	<div class="splash-wait" aria-hidden="true"></div>
{:else}
	<MoonStage labelledby="reset-title">
		<div class="login">
			<div class="readout" aria-hidden="true">
				<span>&gt; LINK THE NET .............. OK</span>
				<span>&gt; {screen.read}{dots(screen.read)}{gm.recovering ? 'OPEN' : 'HALT'}</span>
			</div>
			<h1 id="reset-title">{screen.title}</h1>
			<p class="lede">{screen.lede}</p>
			{#if gm.recovering}
				<NewPasswordForm onsaved={saved} />
			{:else if gm.email}
				<p><a class="action" href="/account">GO TO YOUR ACCOUNT →</a></p>
			{:else}
				<p><a class="action" href="/account?forgot">SEND A NEW LINK →</a></p>
			{/if}
		</div>
	</MoonStage>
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

	.login h1 {
		margin: 0;
		font: 400 clamp(1rem, 2.2vw, 1.3rem) / 1.3 var(--f-label);
		color: var(--bright);
	}

	.lede {
		margin: 0;
		color: var(--muted);
		font: 500 1rem/1.4 var(--f-text);
		overflow-wrap: anywhere;
	}

	p {
		margin: 0;
	}

	.action {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--bright);
		font: 0.8rem var(--f-mono);
		letter-spacing: 0.06em;
	}
</style>
