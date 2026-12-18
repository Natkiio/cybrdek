// The signed-out splash (#192): a live ASCII picture of a rogue AI staring out
// over a night city.
//
// How it works: each frame draws a greyscale scene onto a tiny offscreen canvas
// with one pixel per character cell, reads that back as brightness, and turns
// each cell into a dot, a symbol, a letter or a solid block. A blurred copy is
// added on top for the bloom. Nothing here knows about Svelte.

const DENSE = 'ABDEGHKMNRSWXZ08$%&#@';
const THIN = 'cvxrzjtfil17?<>';
const SYM = '-=+*:;~';

/** Cheap, repeatable hash of two integers to [0, 1). */
export function hash(a: number, b: number): number {
	let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bucket 0–3 is text (dim to bright red), 4 a red block, 5 a white block. */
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

/** The face, drawn once from soft light and shadow (face coords 400 × 520). */
function drawFace(): HTMLCanvasElement {
	const c = document.createElement('canvas');
	c.width = 400;
	c.height = 520;
	const f = c.getContext('2d')!;
	const blob = (x: number, y: number, rx: number, ry: number, v: number, a: number, rot = 0) => {
		f.save();
		f.translate(x, y);
		f.rotate(rot);
		f.scale(rx, ry);
		const q = f.createRadialGradient(0, 0, 0, 0, 0, 1);
		q.addColorStop(0, `rgba(${v},${v},${v},${a})`);
		q.addColorStop(1, `rgba(${v},${v},${v},0)`);
		f.fillStyle = q;
		f.beginPath();
		f.arc(0, 0, 1, 0, 7);
		f.fill();
		f.restore();
	};
	f.beginPath();
	f.moveTo(200, 30);
	f.bezierCurveTo(320, 30, 362, 140, 352, 250);
	f.bezierCurveTo(346, 352, 300, 440, 205, 498);
	f.bezierCurveTo(105, 440, 56, 352, 48, 250);
	f.bezierCurveTo(40, 140, 80, 30, 200, 30);
	f.closePath();
	f.clip();
	// Lit from the right; the left half falls into the dark.
	let q = f.createRadialGradient(268, 300, 10, 225, 280, 265);
	q.addColorStop(0, grey(175));
	q.addColorStop(0.5, grey(108));
	q.addColorStop(1, grey(14));
	f.fillStyle = q;
	f.fillRect(0, 0, 400, 520);
	q = f.createLinearGradient(40, 0, 265, 0);
	q.addColorStop(0, 'rgba(0,0,0,.9)');
	q.addColorStop(0.55, 'rgba(0,0,0,.3)');
	q.addColorStop(1, 'rgba(0,0,0,0)');
	f.fillStyle = q;
	f.fillRect(0, 0, 400, 520);
	q = f.createLinearGradient(0, 20, 0, 175);
	q.addColorStop(0, 'rgba(0,0,0,.97)');
	q.addColorStop(1, 'rgba(0,0,0,0)');
	f.fillStyle = q;
	f.fillRect(0, 0, 400, 175);
	q = f.createLinearGradient(0, 430, 0, 520);
	q.addColorStop(0, 'rgba(0,0,0,0)');
	q.addColorStop(1, 'rgba(0,0,0,.8)');
	f.fillStyle = q;
	f.fillRect(0, 430, 400, 90);
	blob(268, 226, 56, 14, 255, 0.24, -0.05); // brow
	blob(140, 226, 44, 12, 255, 0.1);
	blob(140, 264, 72, 44, 0, 0.97); // eye sockets
	blob(262, 264, 70, 42, 0, 0.92);
	blob(214, 330, 11, 72, 255, 0.45); // nose
	blob(181, 342, 22, 62, 0, 0.6);
	blob(212, 386, 26, 18, 255, 0.45);
	blob(186, 399, 14, 7, 0, 0.9);
	blob(232, 399, 14, 7, 0, 0.85);
	blob(205, 413, 42, 9, 0, 0.6);
	blob(294, 345, 50, 66, 255, 0.38, -0.3); // cheekbone
	blob(302, 412, 40, 42, 0, 0.4);
	blob(110, 360, 40, 70, 0, 0.5);
	blob(208, 446, 58, 7, 0, 0.95); // mouth
	blob(212, 431, 45, 9, 0, 0.35);
	blob(218, 463, 40, 10, 255, 0.28);
	blob(218, 490, 34, 16, 255, 0.22); // chin
	return c;
}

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
	const BUCKETS = [red(0.32), red(0.48), red(0.66), red(0.92), red(1), hot];
	const FACE = drawFace();
	const mouse = { x: 0.5, y: 0.4 };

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
		for (const [layer, lo, span, shade] of [[0, 0.5, 0.24, 78], [1, 0.7, 0.17, 50]]) {
			let x = -3, i = 0;
			while (x < 103) {
				const w = 3 + hash(i, layer + 11) * 7;
				blds.push({ x, w, top: VH * (lo + hash(i, layer + 21) * span), shade, layer, i });
				x += w + hash(i, layer + 31) * 1.4;
				i++;
			}
		}
		blds.push({ x: 5, w: 4, top: VH * 0.3, shade: 82, layer: 0, i: 90, spire: true });
		blds.push({ x: 87, w: 5, top: VH * 0.36, shade: 82, layer: 0, i: 91, spire: true });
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

	function scene(t: number) {
		const o = ox, w = 100, h = VH;
		o.setTransform(1, 0, 0, 1, 0, 0);
		o.globalCompositeOperation = 'source-over';
		o.fillStyle = '#000';
		o.fillRect(0, 0, cols, rows);
		// Drawing units are square: 100 across, VH down.
		o.setTransform(cols / w, 0, 0, rows / h, 0, 0);
		const wide = h < 80;
		const R = wide ? h * 0.36 : Math.min(32, h * 0.27);
		const cx = wide ? 66 : 50, cy = h * (wide ? 0.43 : 0.3);

		o.globalCompositeOperation = 'lighter';
		const glow = o.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 2.4);
		glow.addColorStop(0, grey(22));
		glow.addColorStop(1, grey(0));
		o.fillStyle = glow;
		o.fillRect(0, 0, w, h);
		let lg = o.createLinearGradient(0, h * 0.45, 0, h);
		lg.addColorStop(0, grey(0));
		lg.addColorStop(1, grey(26));
		o.fillStyle = lg;
		o.fillRect(0, h * 0.45, w, h * 0.55);
		// halo rings
		o.save();
		o.translate(cx, cy);
		o.rotate(t * 0.15);
		o.setLineDash([R * 0.25, R * 0.12]);
		o.lineWidth = R * 0.03;
		o.strokeStyle = grey(80);
		o.beginPath();
		o.arc(0, 0, R * 1.42, 0, 7);
		o.stroke();
		o.rotate(-t * 0.38);
		o.setLineDash([R * 0.03, R * 0.07]);
		o.lineWidth = R * 0.018;
		o.strokeStyle = grey(60);
		o.beginPath();
		o.arc(0, 0, R * 1.6, 0, 7);
		o.stroke();
		o.restore();
		o.setLineDash([]);

		o.globalCompositeOperation = 'source-over';
		for (const bd of blds) if (bd.layer === 0) building(o, bd, t, false);

		// the face
		const k = ((R * 2.3) / 520) * (1 + 0.006 * Math.sin(t * 1.2));
		const glitch = t % 4.7 < 0.2;
		o.save();
		o.translate(cx - 200 * k, cy - 262 * k);
		o.scale(k, k);
		o.globalAlpha = glitch ? 0.55 + 0.45 * hash(Math.floor(t * 30), 3) : 1;
		o.drawImage(FACE, 0, 0);
		o.globalAlpha = 1;
		// Eyes: staring, following the pointer, a slow blink, slit pupils in a glitch.
		const mx = Math.max(-1, Math.min(1, (mouse.x - 0.5) * 2));
		const my = Math.max(-1, Math.min(1, (mouse.y - 0.4) * 2));
		const bp = t % 7.3, open = bp < 0.24 ? Math.abs(bp - 0.12) / 0.12 : 1;
		const pulse = 1 + 0.12 * Math.sin(t * 2.2);
		for (const ex of [140, 262]) {
			const ey = 266, lx = ex + mx * 10, ly = ey + my * 5;
			o.globalCompositeOperation = 'lighter';
			let q = o.createRadialGradient(lx, ly, 0, lx, ly, 75 * pulse);
			q.addColorStop(0, 'rgba(255,255,255,.42)');
			q.addColorStop(1, 'rgba(255,255,255,0)');
			o.fillStyle = q;
			o.fillRect(lx - 80, ly - 80, 160, 160);
			o.globalCompositeOperation = 'source-over';
			o.save();
			o.beginPath();
			o.ellipse(ex, ey, 48, 27 * open + 0.1, 0, 0, 7);
			o.clip();
			o.fillStyle = grey(45);
			o.fillRect(ex - 50, ey - 30, 100, 60);
			q = o.createRadialGradient(lx, ly, 3, lx, ly, 23 * pulse);
			q.addColorStop(0, grey(255));
			q.addColorStop(0.7, grey(230));
			q.addColorStop(1, grey(120));
			o.fillStyle = q;
			o.beginPath();
			o.arc(lx, ly, 23 * pulse, 0, 7);
			o.fill();
			o.fillStyle = '#000';
			o.beginPath();
			o.ellipse(lx, ly, glitch ? 3 : 8, glitch ? 21 : 8, 0, 0, 7);
			o.fill();
			o.fillStyle = grey(30);
			o.fillRect(ex - 50, ey - 27 * open - 3, 100, 8);
			o.restore();
		}
		// a stream of data running down from one eye
		o.globalCompositeOperation = 'lighter';
		for (let j = 0; j < 26; j++) {
			const y = (t * 55 + j * 19) % 230;
			const a = (1 - y / 230) * (0.55 + 0.45 * hash(j, Math.floor(t * 12)));
			o.fillStyle = `rgba(255,255,255,${a})`;
			o.fillRect(126 + Math.sin(y * 0.045 + j) * 5, 288 + y, 10, 11);
		}
		o.restore();

		o.globalCompositeOperation = 'source-over';
		for (const bd of blds) if (bd.layer === 1) building(o, bd, t, true);

		// rain and a slow scan beam
		o.globalCompositeOperation = 'lighter';
		o.strokeStyle = grey(70);
		o.lineWidth = 0.18;
		o.beginPath();
		for (let n = 0; n < 80; n++) {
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
		lg.addColorStop(0.5, grey(42));
		lg.addColorStop(1, grey(0));
		o.fillStyle = lg;
		o.fillRect(0, sy - 5, w, 10);
	}

	function draw(t: number) {
		scene(t);
		const px = ox.getImageData(0, 0, cols, rows).data;
		const prog = t / 2.6, fr = Math.floor(t * 10);
		// Now and then a band of rows slips sideways.
		const gl = t % 4.7 < 0.2, gk = Math.floor(t / 4.7);
		const g0 = Math.floor(hash(gk, 5) * rows), gh = 2 + Math.floor(hash(gk, 6) * 5);
		const go = Math.round((hash(fr, 8) - 0.5) * 14);
		const B: (number | string)[][] = [[], [], [], [], [], []];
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
				const cell = glyphFor(v, sd, hash(i, Math.floor(t * 1.6 + sd * 9)));
				if (cell) B[cell.bucket].push(x, y, cell.half ? 'h' : cell.char);
			}
		}
		gx.clearRect(0, 0, g.width, g.height);
		const W = cw * dpr, H = ch * dpr, dy = (ch - fs) * 0.5 * dpr;
		B.forEach((a, k) => {
			gx.fillStyle = BUCKETS[k];
			if (k < 4) for (let j = 0; j < a.length; j += 3) gx.fillText(a[j + 2] as string, (a[j] as number) * W, (a[j + 1] as number) * H + dy);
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
			draw(9); // a finished frame: decoded, eyes open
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
	raf = requestAnimationFrame(frame);

	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		ro.disconnect();
		removeEventListener('pointermove', onMove);
	};
}
