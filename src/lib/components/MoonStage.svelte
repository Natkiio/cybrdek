<script lang="ts">
	// The moon backdrop (#192, #196, #206): a dark red moon over an ASCII night
	// city, full bleed from the bar to the bottom of the screen, with one panel
	// on top and the Homebrew notice along the bottom. Used by the signed-out
	// splash and the login page, so the picture is drawn in one place.
	// The panel sits at the bottom on a phone and on the left on a laptop. The
	// stage is at least the screen's height and grows when its panel needs more
	// room (keyboard open, short landscape screen, zoom), so nothing gets clipped.
	import type { Snippet } from 'svelte';
	import { startAscii } from '#lib/splash/ascii.ts';
	import HomebrewNotice from '#lib/components/HomebrewNotice.svelte';

	let { labelledby, class: extra = '', children }: { labelledby: string; class?: string; children: Snippet } = $props();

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

<section class="moon-stage {extra}" aria-labelledby={labelledby} bind:this={section} style:min-height={fill ? `${fill}px` : undefined}>
	<div class="art" role="img" aria-label="Animated ASCII art: a dark red moon hangs over a night city, bleeding streams of digits onto the streets">
		<canvas bind:this={canvas}></canvas>
		<div class="scan"></div>
	</div>
	<div class="panel">{@render children()}</div>
	<p class="notice"><HomebrewNotice /></p>
</section>

<style>
	/* Full bleed: out of the reading width, cancelling the page's own padding. */
	.moon-stage {
		position: relative;
		display: grid;
		grid-template-rows: 1fr auto;
		width: 100vw;
		margin: -1.25rem calc(50% - 50vw) -1rem;
		min-height: max(34rem, calc(100svh - 3.5rem - 1px));
		overflow: hidden;
		background: var(--bg-0);
	}

	:global(html:has(.moon-stage)) {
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

	.panel {
		position: relative;
		align-self: end;
		margin: 0 0.75rem 0.25rem;
		display: grid;
		gap: 0.6rem;
		padding: 1rem;
		background: rgba(5, 5, 5, 0.86);
		border: 1px solid var(--frame-dim);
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

	/* Laptops: the panel on the left, the moon on the right. */
	@media (min-width: 760px) {
		.panel {
			align-self: center;
			justify-self: start;
			margin: 1.5rem 0 1.5rem clamp(1rem, 3vw, 4.5rem);
			width: min(28rem, 40%);
		}
	}
</style>
