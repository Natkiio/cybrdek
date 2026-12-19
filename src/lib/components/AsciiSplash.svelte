<script lang="ts">
	// The signed-out splash (#192, #196): a dark red moon hangs over an ASCII night
	// city, bleeding streams of digits onto the streets.
	// The picture is drawn by a plain canvas renderer; this component only starts
	// it, and the cleanup returned from the effect stops it when Home unmounts.
	import { startAscii } from '#lib/splash/ascii.ts';
	import HomebrewNotice from '#lib/components/HomebrewNotice.svelte';

	let canvas = $state<HTMLCanvasElement>();
	let section = $state<HTMLElement>();
	/** The height that fills the window below the bar, measured; the CSS guess stands until then. */
	let fill = $state<number>();

	$effect(() => {
		if (!section) return;
		const el = section;
		const measure = () => (fill = innerHeight - (el.getBoundingClientRect().top + scrollY));
		measure();
		addEventListener('resize', measure);
		return () => removeEventListener('resize', measure);
	});

	$effect(() => {
		if (!canvas) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		return startAscii(canvas, still);
	});
</script>

<section class="splash" aria-labelledby="splash-title" bind:this={section} style:height={fill ? `${fill}px` : undefined}>
	<div class="art" role="img" aria-label="Animated ASCII art: a dark red moon hangs over a night city, bleeding streams of digits onto the streets">
		<canvas bind:this={canvas}></canvas>
		<div class="scan"></div>
	</div>
	<div class="copy">
		<div class="readout" aria-hidden="true">
			<span>&gt; BOOT CYBRDEK v2045 ........ OK</span>
			<span>&gt; LINK NIGHT CITY NET ....... OK</span>
			<span>&gt; AWAITING OPERATOR<span class="cursor">_</span></span>
		</div>
		<h2 id="splash-title">Your Crew, Characters, and Campaigns in one Place</h2>
		<p>Make a character, start a campaign and run it as its GM, or join a friend's game with their invite link.</p>
		<div class="ctas">
			<a href="/account?new" class="primary">CREATE ACCOUNT</a>
			<a href="/account">LOG IN</a>
		</div>
	</div>
	<p class="notice"><HomebrewNotice /></p>
</section>

<style>
	/* Full bleed and the whole page: out of the reading width, from the bar to the
	   bottom of the screen, cancelling the page's own padding. The copy panel and
	   the notice stack at the bottom on a phone. */
	.splash {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		width: 100vw;
		margin: -1.25rem calc(50% - 50vw) -1rem;
		height: calc(100svh - 3.5rem - 1px);
		min-height: 34rem;
		overflow: hidden;
		background: var(--bg-0);
	}

	.notice {
		position: relative;
		max-width: none;
		margin: 0;
		padding: 0.5rem clamp(0.75rem, 3vw, 4.5rem);
		background: linear-gradient(transparent, var(--bg-0) 45%);
		color: var(--muted);
		font-size: 0.68rem;
		line-height: 1.45;
	}

	.notice :global(a) {
		color: var(--label);
		text-decoration: underline;
	}

	:global(html:has(.splash)) {
		overflow-x: clip;
	}

	.art,
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}

	.scan {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			repeating-linear-gradient(to bottom, transparent 0 2px, rgba(0, 0, 0, 0.32) 2px 3px),
			radial-gradient(ellipse at center, transparent 55%, rgba(0, 0, 0, 0.6));
	}

	.copy {
		position: relative;
		margin: 0 0.75rem 0.25rem;
		display: grid;
		gap: 0.6rem;
		justify-items: center;
		text-align: center;
		padding: 1rem;
		background: rgba(5, 5, 5, 0.86);
		border: 1px solid var(--frame-dim);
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

	/* Laptops: the panel on the left, the face on the right. */
	@media (min-width: 760px) {
		.copy {
			position: absolute;
			margin: 0;
			left: clamp(1rem, 3vw, 4.5rem);
			right: auto;
			bottom: auto;
			top: 50%;
			transform: translateY(-50%);
			width: min(28rem, 40%);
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
