// The signed-out splash: a live ASCII picture of a giant eye hanging over a
// night city like a moon, crying streams of digits down onto the streets. The
// iris follows the pointer. (#192 made the renderer; #194 swapped in the eye.)
//
// How it works: each frame draws a greyscale scene onto a tiny offscreen canvas
// with one pixel per character cell, reads that back as brightness, and turns
// each cell into a dot, a symbol, a letter or a solid block. A blurred copy is
// added on top for the bloom. Nothing here knows about Svelte.

import eyeUrl from './eye.webp';

const DENSE = 'ABDEGHKMNRSWXZ08$%&#@';
const THIN = 'cvxrzjtfil17?<>';
const SYM = '-=+*:;~';
const DIGITS = '0123456789';

/** Cheap, repeatable hash of two integers to [0, 1). */
export function hash(a: number, b: number): number {
	let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bucket 0–3 is text (dim to bright red), 4 a red block, 5 a white block, 6 white text (only the heads of the digit tears). */
export type Glyph = { bucket: number; char: string; half?: boolean } | null;

/**
 * The tonal ramp: dim dots in the shadows, then symbols, thin letters, dense
 * letters, red blocks, and white only in the hottest spots (the eyes).
 * `v` is brightness 0–1, `seed` the cell's own random number, `flip` a value
 * that changes a few times a second so the letters shimmer.
 */
export function glyphFor(v: number, seed: number, flip: number): Glyph {
	if (v < 0.09) return null;
	if (v < 0.2) return { bucket: 0, char: seed < 0.5 ? '.' : ':' };
	if (v < 0.33) return { bucket: 1, char: SYM[Math.floor(flip * SYM.length)] };
	if (v < 0.48) return { bucket: 2, char: THIN[Math.floor(flip * THIN.length)] };
	if (v < 0.64) return { bucket: 3, char: DENSE[Math.floor(flip * DENSE.length)] };
	return { bucket: v < 0.8 ? 4 : 5, char: '', half: seed < 0.25 };
}

const grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;

function rgb(css: string, fallback: [number, number, number]): [number, number, number] {
	const m = /^#?([0-9a-f]{6})$/i.exec(css.trim());
	if (!m) return fallback;
	const n = parseInt(m[1], 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * The eye picture, prepared once: shrunk to 110 × 110 with a slight blur so its
 * own texture melts into light and dark, then levels stretched and pushed dark.
 */
function prepareEye(im: HTMLImageElement): HTMLCanvasElement {
	const c = document.createElement('canvas');
	c.width = c.height = 110;
	const x = c.getContext('2d', { willReadFrequently: true })!;
	x.imageSmoothingQuality = 'high';
	x.filter = 'blur(1px)';
	x.drawImage(im, 0, 0, 110, 110);
	x.filter = 'none';
	const d = x.getImageData(0, 0, 110, 110), a = d.data, n = 110 * 110;
	const L = new Float32Array(n);
	for (let i = 0; i < n; i++) L[i] = a[i * 4];
	const sorted = Float32Array.from(L).sort();
	const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.985)];
	for (let i = 0; i < n; i++) {
		const v = Math.pow(Math.max(0, Math.min(1, (L[i] - lo) / (hi - lo || 1))), 1.15) * 0.85 * 255;
		a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v;
		a[i * 4 + 3] = 255;
	}
	x.putImageData(d, 0, 0);
	return c;
}

/** Where the digit tears start, along the lower lid, in the eye picture's 400 × 400 space. */
const TEAR_SOURCES = [[120, 250], [146, 258], [170, 262], [194, 264], [218, 262], [242, 256], [262, 248]];

type Building = { x: number; w: number; top: number; shade: number; layer: number; i: number; spire?: boolean };

/**
 * Start the animation on `canvas`. Returns a function that stops it.
 * With `still`, one finished frame is drawn and nothing moves.
 */
export function startAscii(canvas: HTMLCanvasElement, still = false): () => void {
	const tokens = getComputedStyle(document.documentElement);
	const [rr, rg, rb] = rgb(tokens.getPropertyValue('--red'), [255, 31, 75]);
	const [wr, wg, wb] = rgb(tokens.getPropertyValue('--bright'), [255, 255, 255]);
	const ground = tokens.getPropertyValue('--bg-0').trim() || '#050505';
	const red = (a: number) => `rgba(${rr},${rg},${rb},${a})`;
	// The hottest spots are white with a touch of red, as light blooms.
	const hot = `rgb(${Math.round(wr * 0.9 + rr * 0.1)},${Math.round(wg * 0.9 + rg * 0.1)},${Math.round(wb * 0.9 + rb * 0.1)})`;
	const BUCKETS = [red(0.32), red(0.48), red(0.66), red(0.92), red(1), hot, hot];
	const mouse = { x: 0.5, y: 0.35 };
	const gaze = { x: 0, y: 0 };
	let eye: HTMLCanvasElement | null = null;

	let ctx: CanvasRenderingContext2D, g: HTMLCanvasElement, gx: CanvasRenderingContext2D;
	let b: HTMLCanvasElement, bx: CanvasRenderingContext2D, dots: HTMLCanvasElement;
	let ox: CanvasRenderingContext2D;
	let cols = 0, rows = 0, cw = 0, ch = 0, fs = 9, dpr = 1, VH = 50, filt = false, ready = false;
	let seed = new Float32Array(0);
	let blds: Building[] = [];

	function setup(): boolean {
		const r = canvas.getBoundingClientRect();
		if (r.width < 10 || r.height < 10) return false;
		dpr = Math.min(devicePixelRatio || 1, 2);
		canvas.width = Math.round(r.width * dpr);
		canvas.height = Math.round(r.height * dpr);
		ctx = canvas.getContext('2d')!;
		// Safari before 18 has no canvas filters: the bloom falls back to an upscaled copy.
		filt = 'filter' in ctx;
		if (filt) {
			ctx.filter = 'blur(2px)';
			filt = ctx.filter === 'blur(2px)';
			ctx.filter = 'none';
		}
		fs = r.width < 520 ? 7 : 9;
		g = document.createElement('canvas');
		g.width = canvas.width;
		g.height = canvas.height;
		gx = g.getContext('2d')!;
		gx.font = `${fs * dpr}px ${tokens.getPropertyValue('--f-mono') || 'monospace'}`;
		gx.textBaseline = 'top';
		cw = gx.measureText('M').width / dpr || fs * 0.6;
		ch = fs * 1.2;
		cols = Math.floor(r.width / cw);
		rows = Math.floor(r.height / ch);
		const off = document.createElement('canvas');
		off.width = cols;
		off.height = rows;
		ox = off.getContext('2d', { willReadFrequently: true })!;
		b = document.createElement('canvas');
		b.width = Math.ceil(canvas.width / 4);
		b.height = Math.ceil(canvas.height / 4);
		bx = b.getContext('2d')!;
		dots = document.createElement('canvas');
		dots.width = canvas.width;
		dots.height = canvas.height;
		const d = dots.getContext('2d')!;
		const s = Math.max(1, dpr);
		d.fillStyle = red(0.17);
		for (let y = 0; y < rows; y++)
			for (let x = 0; x < cols; x++) d.fillRect((x * cw + cw / 2) * dpr - s / 2, (y * ch + ch * 0.72) * dpr - s / 2, s, s);
		seed = new Float32Array(cols * rows);
		for (let i = 0; i < seed.length; i++) seed[i] = hash(i, 7);
		VH = (100 * r.height) / r.width;
		blds = [];
		for (const [layer, lo, span, shade] of [[0, 0.64, 0.16, 78], [1, 0.78, 0.12, 50]]) {
			let x = -3, i = 0;
			while (x < 103) {
				const w = 3 + hash(i, layer + 11) * 7;
				blds.push({ x, w, top: VH * (lo + hash(i, layer + 21) * span), shade, layer, i });
				x += w + hash(i, layer + 31) * 1.4;
				i++;
			}
		}
		// tall towers either side of the eye
		blds.push({ x: 3, w: 6, top: VH * 0.2, shade: 82, layer: 1, i: 90, spire: true });
		blds.push({ x: 13, w: 4, top: VH * 0.48, shade: 70, layer: 0, i: 92 });
		blds.push({ x: 90, w: 7, top: VH * 0.24, shade: 82, layer: 1, i: 91, spire: true });
		blds.push({ x: 83, w: 5, top: VH * 0.52, shade: 70, layer: 0, i: 93 });
		blds.sort((p, q) => p.layer - q.layer);
		return true;
	}

	function building(o: CanvasRenderingContext2D, bd: Building, t: number, front: boolean) {
		o.fillStyle = grey(bd.shade);
		o.fillRect(bd.x, bd.top, bd.w, VH - bd.top + 1);
		if (bd.spire) {
			o.fillRect(bd.x + bd.w / 2 - 0.15, bd.top - VH * 0.08, 0.3, VH * 0.08);
			if (Math.sin(t * 3 + bd.i) > 0.3) {
				o.fillStyle = grey(255);
				o.fillRect(bd.x + bd.w / 2 - 0.5, bd.top - VH * 0.08 - 0.5, 1, 1);
			}
		}
		let row = 0;
		for (let wy = bd.top + 1; wy < VH; wy += 1.7, row++) {
			let col = 0;
			for (let wx = bd.x + 0.7; wx < bd.x + bd.w - 0.7; wx += 1.4, col++) {
				const h = hash(bd.i * 97 + col + bd.layer * 5000, row);
				let lit = h > 0.6;
				if (h > 0.955) lit = Math.floor(t * 1.3 + h * 40) % 3 !== 0; // a few flicker
				if (lit) {
					o.fillStyle = grey(front ? 255 : 215);
					o.fillRect(wx, wy, 0.85, 1);
				}
			}
		}
	}

	/**
	 * The eye: the picture, then the inside of the eye drawn again shifted toward
	 * the pointer, clipped to the lids. Inside the lids the picture is near-black,
	 * so what reads as the iris (its highlight and glint) is what moves.
	 */
	function drawEye(o: CanvasRenderingContext2D, img: HTMLCanvasElement, t: number) {
		gaze.x += (Math.max(-1, Math.min(1, (mouse.x - 0.5) * 2.2)) - gaze.x) * 0.08;
		gaze.y += (Math.max(-1, Math.min(1, (mouse.y - 0.35) * 2.2)) - gaze.y) * 0.08;
		const tremble = Math.sin(t * 5.3) * 1.2 + Math.sin(t * 8.1) * 0.6;
		const cx = 200, cy = 172, dx = gaze.x * 26 + tremble, dy = gaze.y * 14;
		o.drawImage(img, 0, 0, 400, 400);
		o.save();
		o.beginPath();
		o.ellipse(cx, cy, 106, 68, 0, 0, 7);
		o.clip();
		o.fillStyle = '#000';
		o.fillRect(0, 0, 400, 400);
		o.beginPath();
		o.ellipse(cx + dx, cy + dy, 96, 62, 0, 0, 7);
		o.clip();
		o.drawImage(img, dx, dy, 400, 400);
		o.restore();
	}

	/** Draws the scene; returns where the digit tears start, in drawing units. */
	function scene(t: number): number[][] {
		const o = ox, w = 100, h = VH;
		o.setTransform(1, 0, 0, 1, 0, 0);
		o.globalCompositeOperation = 'source-over';
		o.globalAlpha = 1;
		o.fillStyle = '#000';
		o.fillRect(0, 0, cols, rows);
		// Drawing units are square: 100 across, VH down.
		o.setTransform(cols / w, 0, 0, rows / h, 0, 0);
		// A big square panel in the sky. The eye sits 43% across its picture, so on
		// a phone the panel shifts right to centre the eye itself.
		const wide = h < 80;
		const S = wide ? h * 0.9 : 94;
		const cx = wide ? 62 : 50 + S * 0.09, cy = wide ? h * 0.42 : S * 0.5 + 4;
		const x0 = cx - S / 2, y0 = cy - S / 2, k = S / 400;
		const glitch = t % 4.7 < 0.2;

		o.globalCompositeOperation = 'lighter';
		let lg: CanvasGradient = o.createRadialGradient(cx, cy, S * 0.4, cx, cy, S);
		lg.addColorStop(0, grey(40));
		lg.addColorStop(1, grey(0));
		o.fillStyle = lg;
		o.fillRect(0, 0, w, h);
		lg = o.createLinearGradient(0, h * 0.5, 0, h);
		lg.addColorStop(0, grey(0));
		lg.addColorStop(1, grey(26));
		o.fillStyle = lg;
		o.fillRect(0, h * 0.5, w, h * 0.5);
		o.globalCompositeOperation = 'source-over';

		o.save();
		o.beginPath();
		o.rect(x0, y0, S, S);
		o.clip();
		o.translate(x0, y0);
		o.scale(k, k);
		o.globalAlpha = glitch ? 0.55 + 0.45 * hash(Math.floor(t * 30), 3) : 1;
		if (eye) drawEye(o, eye, t);
		o.globalAlpha = 1;
		// soften the panel's top and side edges into the night
		for (const [ax, ay, bx2, by] of [[0, 0, 0, 60], [0, 0, 40, 0], [400, 0, 360, 0]]) {
			const q = o.createLinearGradient(ax, ay, bx2, by);
			q.addColorStop(0, 'rgba(0,0,0,.85)');
			q.addColorStop(1, 'rgba(0,0,0,0)');
			o.fillStyle = q;
			o.fillRect(0, 0, 400, 400);
		}
		o.restore();

		for (const bd of blds) building(o, bd, t, bd.layer === 1);

		// rain and a slow scan beam
		o.globalCompositeOperation = 'lighter';
		o.strokeStyle = grey(60);
		o.lineWidth = 0.18;
		o.beginPath();
		for (let n = 0; n < 70; n++) {
			const sp = 22 + hash(n, 3) * 30;
			const y = ((hash(n, 2) * h * 1.2 + t * sp) % (h * 1.2)) - h * 0.1;
			const x = (hash(n, 1) * 110 - 5 + y * 0.15) % 105;
			o.moveTo(x, y);
			o.lineTo(x - 0.45, y - 3);
		}
		o.stroke();
		const sy = (((t * 0.12) % 1.4) - 0.2) * h;
		lg = o.createLinearGradient(0, sy - 5, 0, sy + 5);
		lg.addColorStop(0, grey(0));
		lg.addColorStop(0.5, grey(40));
		lg.addColorStop(1, grey(0));
		o.fillStyle = lg;
		o.fillRect(0, sy - 5, w, 10);
		o.globalCompositeOperation = 'source-over';

		return eye ? TEAR_SOURCES.map(([x, y]) => [x0 + x * k, y0 + y * k]) : [];
	}

	function draw(t: number) {
		const sources = scene(t);
		const px = ox.getImageData(0, 0, cols, rows).data;
		// The tears: streams of digits running from the lower lid, cell by cell,
		// a white digit at each head and a red trail behind it.
		const tB = new Int8Array(cols * rows).fill(-1), tC: string[] = [];
		sources.forEach(([sx, sy], s) => {
			const c0 = Math.round((sx / 100) * cols), r0 = Math.round((sy / VH) * rows), span = rows - r0;
			for (let k = 0; k < 10; k++) {
				const id = s * 31 + k, hs = hash(id, 1);
				const speed = 7 + hash(id, 2) * 9, len = 5 + Math.floor(hash(id, 3) * 9);
				const drift = (hash(id, 4) - 0.5) * 0.25, cj = Math.round((hs - 0.5) * 3);
				const head = r0 + Math.floor((t * speed + hs * span) % (span + len));
				for (let r = head - len; r <= head; r++) {
					if (r < r0 || r >= rows) continue;
					const c = c0 + cj + Math.round(drift * (r - r0));
					if (c < 0 || c >= cols) continue;
					const i = r * cols + c;
					tB[i] = r === head ? 6 : 1 - (head - r) / len > 0.5 ? 3 : 2;
					tC[i] = DIGITS[Math.floor(hash(i, Math.floor(t * 14)) * 10)];
				}
			}
		});
		const prog = t / 2.6, fr = Math.floor(t * 10);
		// Now and then a band of rows slips sideways.
		const gl = t % 4.7 < 0.2, gk = Math.floor(t / 4.7);
		const g0 = Math.floor(hash(gk, 5) * rows), gh = 2 + Math.floor(hash(gk, 6) * 5);
		const go = Math.round((hash(fr, 8) - 0.5) * 14);
		const B: (number | string)[][] = [[], [], [], [], [], [], []];
		for (let y = 0; y < rows; y++) {
			const shift = gl && y >= g0 && y < g0 + gh ? go : 0;
			for (let x = 0; x < cols; x++) {
				const i = y * cols + x, sd = seed[i];
				const sx = Math.min(cols - 1, Math.max(0, x - shift));
				const v = Math.pow(px[(y * cols + sx) * 4] / 255, 1.4) * (0.92 + 0.16 * hash(i, fr));
				// On load the picture decodes from the top down.
				const rv = prog * 1.35 - (y / rows) * 0.35;
				if (sd > rv) {
					if (sd < rv + 0.12 && prog < 1.4) B[1].push(x, y, DENSE[Math.floor(hash(i, fr) * DENSE.length)]);
					continue;
				}
				if (tB[i] >= 0) {
					B[tB[i]].push(x, y, tC[i]);
					continue;
				}
				const cell = glyphFor(v, sd, hash(i, Math.floor(t * 1.6 + sd * 9)));
				if (cell) B[cell.bucket].push(x, y, cell.half ? 'h' : cell.char);
			}
		}
		gx.clearRect(0, 0, g.width, g.height);
		const W = cw * dpr, H = ch * dpr, dy = (ch - fs) * 0.5 * dpr;
		B.forEach((a, k) => {
			gx.fillStyle = BUCKETS[k];
			if (k < 4 || k === 6) for (let j = 0; j < a.length; j += 3) gx.fillText(a[j + 2] as string, (a[j] as number) * W, (a[j + 1] as number) * H + dy);
			else
				for (let j = 0; j < a.length; j += 3)
					gx.fillRect((a[j] as number) * W + dpr * 0.6, (a[j + 1] as number) * H + dpr, W - dpr * 1.2, (a[j + 2] === 'h' ? H / 2 : H) - dpr * 2);
		});
		ctx.globalCompositeOperation = 'source-over';
		ctx.filter = 'none';
		ctx.globalAlpha = 1;
		ctx.fillStyle = ground;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(dots, 0, 0);
		bx.clearRect(0, 0, b.width, b.height);
		bx.drawImage(g, 0, 0, b.width, b.height);
		ctx.globalCompositeOperation = 'lighter';
		if (filt) {
			ctx.filter = `blur(${5 * dpr}px)`;
			ctx.drawImage(b, 0, 0, canvas.width, canvas.height);
			ctx.filter = `blur(${1.5 * dpr}px)`;
			ctx.globalAlpha = 0.7;
			ctx.drawImage(g, 0, 0);
			ctx.filter = 'none';
			ctx.globalAlpha = 1;
		} else {
			ctx.globalAlpha = 0.85;
			ctx.drawImage(b, 0, 0, canvas.width, canvas.height);
			ctx.globalAlpha = 1;
		}
		ctx.drawImage(g, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
	}

	let raf = 0, start = -1, last = 0, stopped = false;
	function frame(now: number) {
		if (stopped) return;
		if (!ready) {
			ready = setup();
			if (!ready) {
				raf = requestAnimationFrame(frame);
				return;
			}
			last = 0;
		}
		if (start < 0) start = now;
		if (still) {
			draw(9); // a finished frame, fully decoded
			return;
		}
		raf = requestAnimationFrame(frame);
		if (now - last < 33) return; // about 30 fps
		last = now;
		draw((now - start) / 1000);
	}

	const redo = () => {
		ready = false;
		if (still) {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(frame);
		}
	};
	const ro = new ResizeObserver(redo);
	ro.observe(canvas);
	void document.fonts?.ready.then(() => !stopped && redo());
	const onMove = (e: PointerEvent) => {
		const r = canvas.getBoundingClientRect();
		mouse.x = (e.clientX - r.left) / r.width;
		mouse.y = (e.clientY - r.top) / r.height;
	};
	if (!still) addEventListener('pointermove', onMove);
	const im = new Image();
	im.onload = () => {
		if (stopped) return;
		eye = prepareEye(im);
		if (still) redo(); // the still frame was drawn without the eye
	};
	im.src = eyeUrl;
	raf = requestAnimationFrame(frame);

	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		ro.disconnect();
		removeEventListener('pointermove', onMove);
	};
}
