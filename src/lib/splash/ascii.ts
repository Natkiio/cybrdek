// The signed-out splash: a live ASCII picture of a dark red moon over a night
// city, bleeding: drips hang from its rim and the blood runs on as streams of
// digits down onto the streets. (#192 made the renderer; #196 the moon.)
//
// How it works: each frame draws a greyscale scene onto a tiny offscreen canvas
// with one pixel per character cell, reads that back as brightness, and turns
// each cell into a dot, a symbol, a letter or a solid block. A blurred copy is
// added on top for the bloom. Nothing here knows about Svelte.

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
 * letters, red blocks, and white only in the hottest spots.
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

/** A soft round spot of light (v 255) or shade (v 0). */
function blob(o: CanvasRenderingContext2D, x: number, y: number, r: number, v: number, a: number) {
	const q = o.createRadialGradient(x, y, 0, x, y, r);
	q.addColorStop(0, `rgba(${v},${v},${v},${a})`);
	q.addColorStop(1, `rgba(${v},${v},${v},0)`);
	o.fillStyle = q;
	o.fillRect(x - r, y - r, r * 2, r * 2);
}

/** The drips hanging from the moon's lower rim: angle offset from straight down, and length in radii. */
const DRIPS = [[-0.62, 0.9], [-0.38, 1], [-0.12, 1.25], [0.1, 1.05], [0.34, 1.15], [0.58, 0.85]];

/**
 * One building. Layer 0 is the far row, 1 the middle, 2 the near row.
 * roof: 0 flat, 1 spire with a blinking light, 2 stepped, 3 slanted, 4 dome, 5 antennas and a water tank.
 * win: 0 scattered, 1 lit floors in bands, 2 vertical strips, 3 a sparse grid of big panes.
 */
type Building = { x: number; w: number; top: number; shade: number; layer: number; i: number; roof: number; win: number; sign: boolean };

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
		// Three depths of skyline; each building gets its own width, roof and windows.
		for (const [layer, lo, span, shade, minW, maxW] of [
			[0, 0.56, 0.2, 62, 4, 11],
			[1, 0.68, 0.14, 96, 3, 9],
			[2, 0.82, 0.1, 50, 2, 7]
		]) {
			let x = -3, i = 0;
			while (x < 103) {
				const w = minW + hash(i, layer + 11) * (maxW - minW);
				const tall = hash(i, layer + 41) > 0.9;
				blds.push({
					x, w, layer, i,
					top: VH * (tall ? lo - 0.16 : lo + hash(i, layer + 21) * span),
					shade: shade + Math.floor(hash(i, layer + 51) * 14),
					roof: Math.floor(hash(i, layer + 61) * 6),
					win: Math.floor(hash(i, layer + 71) * 4),
					sign: hash(i, layer + 81) > 0.86
				});
				x += w + (layer === 2 ? hash(i, layer + 31) * 2.2 : hash(i, layer + 31) * 0.8);
				i++;
			}
		}
		// tall towers framing the edges
		blds.push({ x: 3, w: 6, top: VH * 0.2, shade: 82, layer: 1, i: 90, roof: 1, win: 0, sign: false });
		blds.push({ x: 13, w: 4, top: VH * 0.48, shade: 70, layer: 0, i: 92, roof: 3, win: 2, sign: false });
		blds.push({ x: 90, w: 7, top: VH * 0.24, shade: 82, layer: 1, i: 91, roof: 1, win: 1, sign: false });
		blds.push({ x: 83, w: 5, top: VH * 0.52, shade: 70, layer: 0, i: 93, roof: 4, win: 3, sign: false });
		blds.sort((p, q) => p.layer - q.layer);
		return true;
	}

	function building(o: CanvasRenderingContext2D, bd: Building, t: number, front: boolean) {
		const { x, w, top } = bd, mid = x + w / 2;
		o.fillStyle = grey(bd.shade);
		o.fillRect(x, top, w, VH - top + 1);
		o.beginPath();
		if (bd.roof === 1) {
			o.fillRect(mid - 0.15, top - VH * 0.08, 0.3, VH * 0.08);
			if (Math.sin(t * 3 + bd.i) > 0.3) {
				o.fillStyle = grey(255);
				o.fillRect(mid - 0.5, top - VH * 0.08 - 0.5, 1, 1);
				o.fillStyle = grey(bd.shade);
			}
		} else if (bd.roof === 2) {
			o.fillRect(x + w * 0.2, top - 2.2, w * 0.6, 2.2);
			o.fillRect(x + w * 0.35, top - 4, w * 0.3, 1.8);
		} else if (bd.roof === 3) {
			o.moveTo(x, top);
			o.lineTo(x + w, top);
			o.lineTo(x + w, top - w * 0.45);
			o.closePath();
			o.fill();
		} else if (bd.roof === 4) {
			o.arc(mid, top, w * 0.32, Math.PI, 0);
			o.fill();
		} else if (bd.roof === 5) {
			o.fillRect(x + w * 0.25, top - 3.5, 0.25, 3.5);
			o.fillRect(x + w * 0.7, top - 2.2, 0.25, 2.2);
			o.fillRect(x + w * 0.45, top - 1.6, 1.6, 1.6);
		}
		const lit = front ? 255 : 215;
		const step = bd.win === 3 ? 2.6 : 1.7;
		let row = 0;
		for (let wy = top + 1; wy < VH; wy += step, row++) {
			if (bd.win === 1) {
				if (hash(bd.i * 13 + bd.layer * 500, row) > 0.62) {
					o.fillStyle = grey(lit * 0.85);
					o.fillRect(x + 0.5, wy, w - 1, 0.8);
				}
				continue;
			}
			let col = 0;
			const gap = bd.win === 2 ? 2.2 : bd.win === 3 ? 2 : 1.4;
			for (let wx = x + 0.6; wx < x + w - 0.6; wx += gap, col++) {
				const h = hash(bd.i * 97 + col + bd.layer * 5000, row);
				let on = bd.win === 2 ? h > 0.3 : bd.win === 3 ? h > 0.75 : h > 0.6;
				if (h > 0.955) on = Math.floor(t * 1.3 + h * 40) % 3 !== 0; // a few flicker
				if (on) {
					o.fillStyle = grey(lit);
					o.fillRect(wx, wy, bd.win === 2 ? 0.5 : bd.win === 3 ? 1.2 : 0.85, bd.win === 3 ? 1.4 : 1);
				}
			}
		}
		// a neon sign on the side, flickering now and then
		if (bd.sign && w > 3 && Math.sin(t * 7 + bd.i * 3) > -0.85) {
			const sy = top + 3 + hash(bd.i, 7) * Math.max(1, (VH - top) * 0.3);
			o.fillStyle = grey(235);
			o.fillRect(x + w - 0.3, sy, 1.1, 5);
		}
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
		// On a laptop the moon hangs low over the city, right of the copy; on a phone, at the top.
		const wide = h < 80;
		const R = wide ? h * 0.22 : 30, cx = wide ? 66 : 50, cy = wide ? h * 0.33 : R + 10;
		const glitch = t % 4.7 < 0.2;

		o.globalCompositeOperation = 'lighter';
		let g2: CanvasGradient = o.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 2.6);
		g2.addColorStop(0, grey(30));
		g2.addColorStop(1, grey(0));
		o.fillStyle = g2;
		o.fillRect(0, 0, w, h);
		g2 = o.createLinearGradient(0, h * 0.5, 0, h);
		g2.addColorStop(0, grey(0));
		g2.addColorStop(1, grey(26));
		o.fillStyle = g2;
		o.fillRect(0, h * 0.5, w, h * 0.5);
		o.globalCompositeOperation = 'source-over';

		for (const bd of blds) if (bd.layer === 0) building(o, bd, t, false); // the far row sits behind the moon

		o.save();
		o.globalAlpha = glitch ? 0.55 + 0.45 * hash(Math.floor(t * 30), 3) : 1;
		// a faint glow inside the moon
		o.globalCompositeOperation = 'lighter';
		g2 = o.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
		g2.addColorStop(0, grey(0));
		g2.addColorStop(1, grey(34));
		o.fillStyle = g2;
		o.beginPath();
		o.arc(cx, cy, R, 0, 7);
		o.fill();
		o.globalCompositeOperation = 'source-over';
		// The lit crescent along the inside of the lower-left curve: the disc minus
		// the same disc pushed up and right, bright at the rim, fading inward.
		o.save();
		o.beginPath();
		o.arc(cx, cy, R * 0.98, 0, 7);
		o.arc(cx + R * 0.3, cy - R * 0.3, R * 1.02, 0, 7, true);
		o.clip('evenodd');
		g2 = o.createLinearGradient(cx - R * 0.75, cy + R * 0.75, cx, cy);
		g2.addColorStop(0, grey(222));
		g2.addColorStop(0.35, grey(185));
		g2.addColorStop(1, grey(120));
		o.fillStyle = g2;
		o.fillRect(cx - R, cy - R, R * 2, R * 2);
		for (const [dx, dy, r] of [[-0.55, 0.45, 0.09], [-0.3, 0.68, 0.07], [-0.72, 0.1, 0.06], [0.05, 0.78, 0.06]])
			blob(o, cx + dx * R, cy + dy * R, r * R, 255, 0.25 + 0.15 * Math.sin(t * 1.3 + dx * 9));
		o.restore();
		// The outline, three-quarters of the way round in dark red, the gap at the upper right.
		const a1 = Math.PI * 1.5 + 0.04 * Math.sin(t * 0.5);
		o.lineCap = 'round';
		o.strokeStyle = grey(150);
		o.lineWidth = R * 0.16;
		o.beginPath();
		o.arc(cx, cy, R, 0, a1);
		o.stroke();
		o.strokeStyle = grey(190);
		o.lineWidth = R * 0.07;
		o.beginPath();
		o.arc(cx, cy, R, 0, a1);
		o.stroke();
		// The drips: each slowly swells, stretches and lets go.
		const sources: number[][] = [];
		DRIPS.forEach(([a, len], i) => {
			const ang = Math.PI / 2 + a * 1.05;
			const rx = cx + Math.cos(ang) * R, ry = cy + Math.sin(ang) * R;
			const cyc = 9 + i * 1.7, p = ((t + i * 2.3) % cyc) / cyc;
			const L = R * len * (0.25 + 0.75 * Math.min(1, p * 1.4));
			const wd = R * (0.06 + 0.02 * Math.sin(i * 2.1));
			o.fillStyle = grey(168);
			o.beginPath();
			o.moveTo(rx - wd, ry - wd);
			o.quadraticCurveTo(rx - wd * 0.5, ry + L * 0.6, rx - wd * 0.35, ry + L);
			o.lineTo(rx + wd * 0.35, ry + L);
			o.quadraticCurveTo(rx + wd * 0.5, ry + L * 0.6, rx + wd, ry - wd);
			o.fill();
			const br = wd * (0.8 + 0.4 * Math.min(1, p * 1.6));
			o.fillStyle = grey(190);
			o.beginPath();
			o.ellipse(rx, ry + L, br, br * 1.25, 0, 0, 7);
			o.fill();
			sources.push([rx, ry + L + br]);
		});
		o.restore();

		for (const bd of blds) if (bd.layer > 0) building(o, bd, t, bd.layer === 2);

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
		g2 = o.createLinearGradient(0, sy - 5, 0, sy + 5);
		g2.addColorStop(0, grey(0));
		g2.addColorStop(0.5, grey(40));
		g2.addColorStop(1, grey(0));
		o.fillStyle = g2;
		o.fillRect(0, sy - 5, w, 10);
		o.globalCompositeOperation = 'source-over';
		return sources;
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
	raf = requestAnimationFrame(frame);

	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		ro.disconnect();
	};
}
