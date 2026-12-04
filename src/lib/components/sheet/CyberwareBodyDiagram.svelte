<script lang="ts">
	import type { BodyRegion } from '#lib/rulesets/red/cyberware-location.ts';

	let { regions }: { regions: readonly BodyRegion[] } = $props();
	const active = (region: BodyRegion) => regions.includes(region);

	// Highlight shapes traced over /images/cyberware-body.webp, in its own pixels
	// (480 × 720). They stay invisible until their region is selected.
	type Shape = { ellipse: [cx: number, cy: number, rx: number, ry: number] } | { points: string };
	const SHAPES: Record<BodyRegion, Shape[]> = {
		head: [{ ellipse: [240, 49, 30, 40] }],
		eyes: [{ ellipse: [226, 58, 10, 6] }, { ellipse: [254, 58, 10, 6] }],
		ears: [{ ellipse: [207, 63, 8, 14] }, { ellipse: [273, 63, 8, 14] }],
		face: [{ points: '220,52 260,52 262,72 252,86 240,90 228,86 218,72' }],
		neck: [{ points: '222,92 258,92 262,120 218,120' }],
		torso: [{ points: '218,113 262,113 326,131 305,197 295,262 309,323 240,345 171,323 185,262 176,197 155,131' }],
		arms: [
			{ points: '150,132 175,198 150,240 132,280 104,330 85,320 102,265 117,225 139,180' },
			{ points: '330,132 305,198 330,240 348,280 376,330 395,320 378,265 363,225 341,180' }
		],
		hands: [
			{ points: '85,318 104,330 102,365 88,398 70,396 55,360 68,342' },
			{ points: '395,318 376,330 378,365 392,398 410,396 425,360 412,342' }
		],
		legs: [
			{ points: '171,323 240,345 220,400 215,480 206,540 197,600 190,650 162,650 162,600 156,540 170,480 164,400' },
			{ points: '309,323 240,345 260,400 265,480 274,540 283,600 290,650 318,650 318,600 324,540 310,480 316,400' }
		],
		feet: [
			{ points: '162,650 190,650 192,690 190,708 142,708 145,692 160,672' },
			{ points: '318,650 290,650 288,690 290,708 338,708 335,692 320,672' }
		]
	};
	const ORDER: BodyRegion[] = ['torso', 'arms', 'legs', 'hands', 'feet', 'neck', 'head', 'face', 'ears', 'eyes'];
</script>

<svg viewBox="0 0 480 720" role="img" aria-label="Front view body diagram showing selected cyberware regions">
	<image href="/images/cyberware-body.webp" width="480" height="720" />
	{#each ORDER as region (region)}
		<g class="part" class:active={active(region)} data-region={region}>
			{#each SHAPES[region] as shape, i (i)}
				{#if 'ellipse' in shape}
					<ellipse cx={shape.ellipse[0]} cy={shape.ellipse[1]} rx={shape.ellipse[2]} ry={shape.ellipse[3]} />
				{:else}
					<polygon points={shape.points} />
				{/if}
			{/each}
		</g>
	{/each}
</svg>

<style>
	svg { display: block; width: min(100%, 180px); height: auto; margin: 0 auto; }
	.part { fill: transparent; stroke: none; }
	.part.active {
		fill: var(--red);
		fill-opacity: 0.55;
		stroke: var(--bright);
		stroke-width: 2;
		stroke-linejoin: round;
		filter: drop-shadow(0 0 8px var(--red-glow));
	}
</style>
