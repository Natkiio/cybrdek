<script lang="ts">
	// The battle table's board (#177): a map image with a square grid and tokens
	// on top, in the map's own pixels. Pan with one finger or the mouse, pinch or
	// scroll to zoom. A token you may move can be dragged, or tapped and then a
	// square tapped (easier on a phone), or moved with the arrow keys.
	// With the ruler on (#178), one finger measures instead: drag from one
	// square to another, or tap the start and then the end. Pinch still zooms.
	import { onMount, untrack } from 'svelte';
	import { cellOf, clampToMap, initials, snap, squaresBetween, step, type Grid } from '#lib/vtt/grid.ts';
	import type { Reveal, Token } from '#lib/vtt/api.ts';

	let {
		imageUrl,
		width,
		height,
		grid,
		tokens,
		showGrid = true,
		selectedId = $bindable<string | undefined>(),
		canMove,
		onmove,
		measuring = $bindable(false),
		describe = (squares: number) => `${squares} SQ`,
		fog = null,
		revealing = false,
		onreveal
	}: {
		imageUrl: string;
		width: number;
		height: number;
		grid: Grid;
		tokens: readonly Token[];
		showGrid?: boolean;
		selectedId?: string;
		canMove: (token: Token) => boolean;
		onmove: (token: Token, x: number, y: number) => void;
		/** The ruler is on. */
		measuring?: boolean;
		/** What a measured distance reads as: the ruleset knows metres and range DVs. */
		describe?: (squares: number) => string;
		/**
		 * Fog of war (#179): the revealed areas, and whether this viewer is the GM
		 * (who sees through it, dimmed). Players are only ever sent the tokens in view.
		 */
		fog?: { reveals: readonly Reveal[]; gm: boolean } | null;
		/** The GM is revealing: drag a rectangle, or tap one square. */
		revealing?: boolean;
		onreveal?: (area: Omit<Reveal, 'id'>) => void;
	} = $props();

	// The rectangle being dragged out while revealing, in map pixels.
	let drawing = $state<Omit<Reveal, 'id'> | null>(null);
	/** Grid corners: a revealed area always lines up with whole squares. */
	const corner = (p: { x: number; y: number }) => clampToMap(snap(grid, p.x, p.y, 2), width, height);
	function areaBetween(a: { x: number; y: number }, b: { x: number; y: number }): Omit<Reveal, 'id'> {
		return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
	}
	function squareAt(p: { x: number; y: number }): Omit<Reveal, 'id'> {
		const { col, row } = cellOf(grid, p.x, p.y);
		const x = Math.max(0, grid.x + col * grid.size);
		const y = Math.max(0, grid.y + row * grid.size);
		return { x, y, w: Math.min(grid.size, width - x), h: Math.min(grid.size, height - y) };
	}

	type Point = { x: number; y: number };
	// `pending`: the start has been tapped and the next tap sets the end.
	let ruler = $state<{ from: Point; to: Point; pending: boolean } | null>(null);
	const measured = $derived(ruler ? squaresBetween(grid, ruler.from, ruler.to) : null);

	// Turning the ruler on starts it from the selected token, if there is one.
	$effect(() => {
		if (!measuring) {
			ruler = null;
			return;
		}
		const from = untrack(() => selected);
		ruler = from ? { from: { x: from.x, y: from.y }, to: { x: from.x, y: from.y }, pending: true } : null;
	});

	let viewport = $state<HTMLDivElement>();
	let view = $state({ x: 0, y: 0, scale: 1 });
	// While a token is dragged it is drawn here, not where the server last put it.
	let dragging = $state<{ id: string; x: number; y: number } | null>(null);

	const MIN_SCALE = 0.05;
	const MAX_SCALE = 6;
	const TAP_PX = 6; // less movement than this is a tap, not a drag

	const selected = $derived(tokens.find((t) => t.id === selectedId));

	function fit() {
		if (!viewport) return;
		const { width: vw, height: vh } = viewport.getBoundingClientRect();
		if (!vw || !vh) return;
		const scale = Math.min(vw / width, vh / height);
		view = { scale, x: (vw - width * scale) / 2, y: (vh - height * scale) / 2 };
	}

	onMount(() => {
		fit();
		const observer = new ResizeObserver(() => {
			// Refit only until the viewer has moved the view themselves.
			if (!touched) fit();
		});
		if (viewport) observer.observe(viewport);
		return () => observer.disconnect();
	});

	let touched = false;

	function toMap(clientX: number, clientY: number) {
		const rect = viewport!.getBoundingClientRect();
		return { x: (clientX - rect.left - view.x) / view.scale, y: (clientY - rect.top - view.y) / view.scale };
	}

	function zoomAt(clientX: number, clientY: number, factor: number) {
		const rect = viewport!.getBoundingClientRect();
		const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
		const px = clientX - rect.left;
		const py = clientY - rect.top;
		view = { scale, x: px - ((px - view.x) / view.scale) * scale, y: py - ((py - view.y) / view.scale) * scale };
		touched = true;
	}

	function place(token: Token, x: number, y: number) {
		const to = clampToMap(snap(grid, x, y, token.size), width, height);
		if (to.x !== token.x || to.y !== token.y) onmove(token, to.x, to.y);
	}

	// ---- pointers: one finger pans (or drags a token), two pinch ----
	const pointers = new Map<number, { x: number; y: number }>();
	let gesture:
		| { kind: 'pan'; startX: number; startY: number; viewX: number; viewY: number; moved: boolean }
		| { kind: 'token'; token: Token; startX: number; startY: number; moved: boolean }
		| { kind: 'pinch'; distance: number }
		| { kind: 'measure'; from: Point; startX: number; startY: number; moved: boolean }
		| { kind: 'reveal'; from: Point; startX: number; startY: number; moved: boolean }
		| null = null;

	const distance = () => {
		const [a, b] = [...pointers.values()];
		return Math.hypot(a.x - b.x, a.y - b.y);
	};

	function down(event: PointerEvent, token?: Token) {
		if (event.button !== 0 && event.pointerType === 'mouse') return;
		viewport!.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 2) {
			gesture = { kind: 'pinch', distance: distance() };
			dragging = null;
		} else if (revealing) {
			gesture = { kind: 'reveal', from: toMap(event.clientX, event.clientY), startX: event.clientX, startY: event.clientY, moved: false };
		} else if (measuring) {
			gesture = { kind: 'measure', from: pointAt(event, token), startX: event.clientX, startY: event.clientY, moved: false };
		} else if (token && canMove(token)) {
			gesture = { kind: 'token', token, startX: event.clientX, startY: event.clientY, moved: false };
		} else {
			gesture = { kind: 'pan', startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y, moved: false };
		}
		if (token) event.stopPropagation();
	}

	function move(event: PointerEvent) {
		if (!pointers.has(event.pointerId)) return;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (gesture?.kind === 'pinch' && pointers.size === 2) {
			const next = distance();
			const [a, b] = [...pointers.values()];
			zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, next / gesture.distance);
			gesture.distance = next;
		} else if (gesture?.kind === 'pan') {
			const dx = event.clientX - gesture.startX;
			const dy = event.clientY - gesture.startY;
			if (Math.hypot(dx, dy) > TAP_PX) gesture.moved = true;
			if (gesture.moved) {
				view = { ...view, x: gesture.viewX + dx, y: gesture.viewY + dy };
				touched = true;
			}
		} else if (gesture?.kind === 'reveal') {
			if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > TAP_PX) gesture.moved = true;
			if (gesture.moved) drawing = areaBetween(corner(gesture.from), corner(toMap(event.clientX, event.clientY)));
		} else if (gesture?.kind === 'measure') {
			if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > TAP_PX) gesture.moved = true;
			if (gesture.moved) ruler = { from: gesture.from, to: pointAt(event), pending: false };
		} else if (gesture?.kind === 'token') {
			if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > TAP_PX) gesture.moved = true;
			if (gesture.moved) dragging = { id: gesture.token.id, ...toMap(event.clientX, event.clientY) };
		}
	}

	function up(event: PointerEvent) {
		if (!pointers.has(event.pointerId)) return;
		pointers.delete(event.pointerId);
		const done = gesture;
		if (pointers.size > 0) return; // still pinching or panning with the other finger
		gesture = null;
		if (done?.kind === 'reveal') {
			const area = done.moved ? drawing : squareAt(done.from);
			drawing = null;
			if (area && area.w > 0 && area.h > 0) onreveal?.(area);
		} else if (done?.kind === 'measure') {
			if (done.moved) return;
			// A tap: the end of a ruler already started, or the start of a new one.
			ruler = ruler?.pending ? { ...ruler, to: done.from, pending: false } : { from: done.from, to: done.from, pending: true };
		} else if (done?.kind === 'token') {
			if (done.moved && dragging) place(done.token, dragging.x, dragging.y);
			else selectedId = selectedId === done.token.id ? undefined : done.token.id;
			dragging = null;
		} else if (done?.kind === 'pan' && !done.moved) {
			// A tap on the map: move the selected token there, if it's yours to move.
			if (selected && canMove(selected)) {
				const at = toMap(event.clientX, event.clientY);
				place(selected, at.x, at.y);
			} else selectedId = undefined;
		}
	}

	/** Where a ruler end goes: a token's centre, or the middle of the square under the pointer. */
	function pointAt(event: PointerEvent, token?: Token): Point {
		if (token) return { x: token.x, y: token.y };
		const at = toMap(event.clientX, event.clientY);
		return clampToMap(snap(grid, at.x, at.y), width, height);
	}

	function cancel(event: PointerEvent) {
		pointers.delete(event.pointerId);
		if (pointers.size === 0) {
			gesture = null;
			dragging = null;
			drawing = null;
		}
	}

	function wheel(event: WheelEvent) {
		event.preventDefault();
		zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0015));
	}

	function key(event: KeyboardEvent, token: Token) {
		const arrows: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			selectedId = selectedId === token.id ? undefined : token.id;
		} else if (arrows[event.key] && canMove(token)) {
			event.preventDefault();
			const to = step(grid, token, ...arrows[event.key], token.size);
			place(token, to.x, to.y);
		} else if (event.key === 'Escape') selectedId = undefined;
	}

	const zoomButton = (factor: number) => {
		const rect = viewport!.getBoundingClientRect();
		zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
	};

	const where = (token: Token) => (dragging?.id === token.id ? dragging : token);
	const radius = (token: Token) => (token.size * grid.size) / 2 - Math.max(2, grid.size * 0.06);
</script>

<div class="board">
	<div
		class="viewport"
		class:measuring={measuring || revealing}
		bind:this={viewport}
		role="application"
		aria-label="Battle map. Drag to pan, pinch or scroll to zoom."
		onpointerdown={(e) => down(e)}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={cancel}
		onwheel={wheel}
	>
		<div class="stage" style:width="{width}px" style:height="{height}px"
			style:transform="translate({view.x}px, {view.y}px) scale({view.scale})">
			<img src={imageUrl} alt="" {width} {height} draggable="false" />
			<svg viewBox="0 0 {width} {height}" {width} {height}>
				{#if showGrid}
					<defs>
						<pattern id="vtt-grid" patternUnits="userSpaceOnUse" x={grid.x} y={grid.y} width={grid.size} height={grid.size}>
							<path d="M {grid.size} 0 L 0 0 0 {grid.size}" class="line" />
						</pattern>
					</defs>
					<rect width={width} height={height} fill="url(#vtt-grid)" />
				{/if}
				{#if fog}
					<!-- Fog of war: covered everywhere except the revealed areas. -->
					<mask id="vtt-fog">
						<rect width={width} height={height} fill="white" />
						{#each fog.reveals as r (r.id)}<rect x={r.x} y={r.y} width={r.w} height={r.h} fill="black" />{/each}
					</mask>
					<rect class="fog" class:gm={fog.gm} width={width} height={height} mask="url(#vtt-fog)" />
					{#if fog.gm}
						{#each fog.reveals as r (r.id)}<rect class="revealed" x={r.x} y={r.y} width={r.w} height={r.h} />{/each}
					{/if}
				{/if}
				{#if drawing}<rect class="drawing" x={drawing.x} y={drawing.y} width={drawing.w} height={drawing.h} />{/if}
				{#each tokens as token (token.id)}
					{@const at = where(token)}
					{@const r = radius(token)}
					<g
						class="token {token.color}"
						class:selected={token.id === selectedId}
						class:hidden={token.hidden}
						class:movable={canMove(token)}
						transform="translate({at.x} {at.y})"
						role="button"
						tabindex="0"
						aria-label="{token.label}{token.hidden ? ', hidden from players' : ''}{canMove(token) ? ', arrow keys move it' : ''}"
						aria-pressed={token.id === selectedId}
						onpointerdown={(e) => down(e, token)}
						onkeydown={(e) => key(e, token)}
					>
						{#if token.id === selectedId}<circle class="ring" r={r + grid.size * 0.12} />{/if}
						<circle class="face" {r} />
						<text dy="0.35em" font-size={r * 0.8}>{initials(token.label)}</text>
					</g>
				{/each}
				{#if ruler}
					<g class="ruler" aria-hidden="true">
						<line x1={ruler.from.x} y1={ruler.from.y} x2={ruler.to.x} y2={ruler.to.y} />
						<circle cx={ruler.from.x} cy={ruler.from.y} r={grid.size * 0.12} />
						{#if !ruler.pending}<circle cx={ruler.to.x} cy={ruler.to.y} r={grid.size * 0.12} />{/if}
					</g>
				{/if}
			</svg>
		</div>
	</div>
	{#if measuring}
		<p class="readout" role="status">
			{#if ruler && !ruler.pending && measured !== null}{describe(measured)}
			{:else if ruler}Now tap where to measure to.
			{:else}Drag, or tap a start and then an end.{/if}
		</p>
	{/if}
	<div class="zoom" aria-label="Zoom">
		<button type="button" aria-pressed={measuring} onclick={() => (measuring = !measuring)}>RULER</button>
		<button type="button" aria-label="Zoom in" onclick={() => zoomButton(1.25)}>+</button>
		<button type="button" aria-label="Zoom out" onclick={() => zoomButton(0.8)}>−</button>
		<button type="button" aria-label="Fit the map" onclick={() => { touched = false; fit(); }}>FIT</button>
	</div>
</div>

<style>
	.board { position: relative; height: 100%; min-height: 0; }
	.viewport {
		position: absolute;
		inset: 0;
		overflow: hidden;
		touch-action: none; /* the board does its own panning and pinching */
		background: var(--bg-0);
		cursor: grab;
		user-select: none;
	}
	.stage { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
	.stage img, .stage svg { position: absolute; inset: 0; display: block; }
	.stage img { pointer-events: none; }
	.line { fill: none; stroke: var(--bright-glow); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
	.token { cursor: pointer; outline: none; }
	.token.movable { cursor: grab; }
	.face { fill: var(--bg-1); stroke-width: 4; vector-effect: non-scaling-stroke; }
	.token text { fill: var(--value); text-anchor: middle; font-family: var(--f-label); pointer-events: none; }
	.red .face { stroke: var(--red); }
	.white .face { stroke: var(--bright); }
	.grey .face { stroke: var(--frame); }
	.dark .face { stroke: var(--red-dim); fill: var(--bg-3); }
	.token.hidden { opacity: 0.45; }
	.token.hidden .face { stroke-dasharray: 6 4; }
	.ring { fill: none; stroke: var(--red-soft); stroke-width: 3; stroke-dasharray: 8 5; vector-effect: non-scaling-stroke; }
	.token:focus-visible .face { stroke: var(--bright); stroke-width: 6; }
	.viewport.measuring { cursor: crosshair; }
	.fog { fill: var(--bg-0); }
	.fog.gm { opacity: 0.6; }
	.revealed { fill: none; stroke: var(--bright); stroke-width: 2; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
	.drawing { fill: var(--bright-glow); stroke: var(--bright); stroke-width: 2; vector-effect: non-scaling-stroke; }
	.ruler line { stroke: var(--bright); stroke-width: 3; stroke-dasharray: 10 6; vector-effect: non-scaling-stroke; }
	.ruler circle { fill: var(--red); stroke: var(--bright); stroke-width: 2; vector-effect: non-scaling-stroke; }
	.readout {
		position: absolute; left: 0.5rem; top: 0.5rem; right: 0.5rem; margin: 0; width: fit-content; max-width: calc(100% - 1rem);
		padding: 0.35rem 0.6rem; background: var(--bg-1); border: 1px solid var(--frame); color: var(--value);
		font-family: var(--f-label); letter-spacing: 0.05em; pointer-events: none;
	}
	.zoom { position: absolute; right: 0.5rem; bottom: 0.5rem; display: flex; gap: 0.35rem; }
	.zoom button { min-width: 44px; min-height: 44px; background: var(--bg-1); }
	.zoom button[aria-pressed='true'] { border-color: var(--red); color: var(--bright); }
</style>
