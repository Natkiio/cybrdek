<script lang="ts">
	import type { BodyRegion } from '#lib/rulesets/red/cyberware-location.ts';

	let { regions }: { regions: readonly BodyRegion[] } = $props();
	const active = (region: BodyRegion) => regions.includes(region);
</script>

<svg viewBox="0 0 180 300" role="img" aria-label="Front view body diagram showing selected cyberware regions">
	<g class="part" class:active={active('head')}><ellipse cx="90" cy="30" rx="20" ry="25" /></g>
	<g class="part detail" class:active={active('ears')}><ellipse cx="67" cy="31" rx="4" ry="8" /><ellipse cx="113" cy="31" rx="4" ry="8" /></g>
	<g class="part detail" class:active={active('eyes')}><ellipse cx="82" cy="26" rx="4" ry="2" /><ellipse cx="98" cy="26" rx="4" ry="2" /></g>
	<g class="part detail" class:active={active('face')}><path d="M80 39 Q90 47 100 39 L99 49 Q90 57 81 49 Z" /></g>
	<g class="part" class:active={active('neck')}><path d="M82 54 L82 64 L98 64 L98 54" /></g>
	<g class="part" class:active={active('torso')}><path d="M82 62 L67 69 L71 140 L65 166 L115 166 L109 140 L113 69 L98 62 Z" /></g>
	<g class="part" class:active={active('arms')}><path d="M66 70 L55 74 L40 123 L34 164 L48 168 L55 132 L72 91 Z" /><path d="M114 70 L125 74 L140 123 L146 164 L132 168 L125 132 L108 91 Z" /></g>
	<g class="part" class:active={active('hands')}><path d="M34 166 L47 169 L45 193 L38 204 L31 189 Z" /><path d="M146 166 L133 169 L135 193 L142 204 L149 189 Z" /></g>
	<g class="part" class:active={active('legs')}><path d="M65 168 L89 168 L86 227 L78 274 L62 273 L65 224 Z" /><path d="M91 168 L115 168 L115 224 L118 273 L102 274 L94 227 Z" /></g>
	<g class="part" class:active={active('feet')}><path d="M62 275 L78 276 L79 289 L57 290 Z" /><path d="M102 276 L118 275 L123 290 L101 289 Z" /></g>
</svg>

<style>
	svg { display: block; width: min(100%, 180px); height: auto; margin: 0 auto; }
	.part { fill: var(--bg-3); stroke: var(--frame); stroke-width: 1.5; stroke-linejoin: round; }
	.part.detail { fill: var(--bg-2); }
	.part.active { fill: var(--red); stroke: var(--bright); filter: drop-shadow(0 0 5px var(--red-glow)); }
</style>
