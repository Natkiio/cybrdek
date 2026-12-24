<script lang="ts">
	// The signed-out splash (#192, #196): a dark red moon hangs over an ASCII night
	// city, bleeding streams of digits onto the streets. MoonStage draws the
	// picture and the notice (#206); this is the copy panel on top.
	import MoonStage from '#lib/components/MoonStage.svelte';
</script>

<MoonStage labelledby="splash-title" class="splash">
	<div class="copy">
		<div class="readout" aria-hidden="true">
			<span>&gt; BOOT CYBRDEK v2076 ........ OK</span>
			<span>&gt; LINK THE NET .............. OK</span>
			<span>&gt; AWAITING OPERATOR<span class="cursor">_</span></span>
		</div>
		<h2 id="splash-title">Your Crew, Characters, and Campaigns in one Place</h2>
		<p>Make a character, start a campaign and run it as its GM, or join a friend's game with their invite link.</p>
		<div class="ctas">
			<a href="/account?new" class="primary">CREATE ACCOUNT</a>
			<a href="/account">LOG IN</a>
		</div>
	</div>
</MoonStage>

<style>
	.copy {
		display: grid;
		gap: 0.6rem;
		justify-items: center;
		text-align: center;
	}

	.readout {
		display: grid;
		gap: 2px;
		font: 0.8rem var(--f-mono);
		color: var(--muted);
		text-align: left;
	}

	.cursor {
		color: var(--red);
	}

	h2 {
		margin: 0;
		font: 400 clamp(1rem, 2.2vw, 1.3rem) / 1.3 var(--f-label);
		color: var(--bright);
		max-width: 30ch;
	}

	p {
		margin: 0;
		max-width: 52ch;
		color: var(--muted);
		font: 500 1rem/1.4 var(--f-text);
	}

	.ctas {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		justify-content: center;
	}

	.ctas a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		min-width: 10rem;
		padding: 0 1rem;
		border: 1px solid var(--frame);
		color: var(--value);
		font: 400 0.75rem var(--f-label);
		letter-spacing: 0.06em;
		text-decoration: none;
	}

	.ctas a.primary {
		background: var(--red);
		border-color: var(--red);
		color: var(--ink-on-red);
	}

	.ctas a:focus-visible {
		outline: 2px dashed var(--bright);
		outline-offset: 2px;
	}

	/* Laptops: the panel sits on the left, so its text lines up left. */
	@media (min-width: 760px) {
		.copy {
			justify-items: start;
			text-align: left;
		}

		.ctas {
			justify-content: flex-start;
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
</style>
