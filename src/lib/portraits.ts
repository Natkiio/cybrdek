import { supabase } from '#lib/supabase/client.ts';

const BUCKET = 'character-portraits';
const CACHE = 'cybrdek-character-portraits';
const MAX_SOURCE = 20 * 1024 * 1024;
const MAX_STORED = 512 * 1024;
const EDGE = 256;

export const portraitPath = (owner: string, id: string) =>
	`${owner}/${Array.from(new TextEncoder().encode(id), byte => byte.toString(16).padStart(2, '0')).join('')}`;

const cacheKey = (owner: string, id: string) => `/__portraits/${portraitPath(owner, id)}`;

export async function preparePortrait(file: File): Promise<Blob> {
	if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP image.');
	if (file.size > MAX_SOURCE) throw new Error('Choose an image under 20 MB.');
	let image: ImageBitmap;
	try { image = await createImageBitmap(file); }
	catch { throw new Error('This image could not be opened.'); }
	try {
		const scale = Math.min(1, EDGE / Math.max(image.width, image.height));
		for (const quality of [0.85, 0.7, 0.5]) {
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(image.width * scale));
			canvas.height = Math.max(1, Math.round(image.height * scale));
			const context = canvas.getContext('2d');
			if (!context) throw new Error('This browser cannot resize images.');
			context.imageSmoothingQuality = 'high';
			context.drawImage(image, 0, 0, canvas.width, canvas.height);
			const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
			const result = blob?.type === 'image/webp' ? blob : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
			if (result && result.size <= MAX_STORED && ['image/webp', 'image/jpeg'].includes(result.type)) return result;
		}
		throw new Error('The image is too detailed. Try a smaller file.');
	} finally { image.close(); }
}

async function cache() {
	return typeof caches === 'undefined' ? undefined : caches.open(CACHE).catch(() => undefined);
}

/** `cloud` false: this device's copy only. Asked before the login is confirmed,
 *  the server says "missing", which would delete that copy. */
export async function loadPortrait(owner: string, id: string, cloud = true): Promise<Blob | null> {
	const saved = await cache();
	const cached = await saved?.match(cacheKey(owner, id));
	if (!cloud || (typeof navigator !== 'undefined' && !navigator.onLine)) return cached?.blob() ?? null;
	const { data, error } = await supabase().storage.from(BUCKET).download(portraitPath(owner, id));
	if (data) {
		await saved?.put(cacheKey(owner, id), new Response(data, { headers: { 'Content-Type': data.type } })).catch(() => {});
		return data;
	}
	// An actual missing object means it was removed on another device. A failed
	// connection still gets the local copy.
	if (error && ('status' in error) && error.status === 404) {
		await saved?.delete(cacheKey(owner, id));
		return null;
	}
	return cached?.blob() ?? null;
}

export async function savePortrait(owner: string, id: string, blob: Blob): Promise<string | null> {
	const { error } = await supabase().storage.from(BUCKET).upload(portraitPath(owner, id), blob, { contentType: blob.type, upsert: true });
	if (error) return 'Portrait upload failed. Check your connection and try again.';
	await (await cache())?.put(cacheKey(owner, id), new Response(blob, { headers: { 'Content-Type': blob.type } })).catch(() => {});
	window.dispatchEvent(new CustomEvent('portrait-changed', { detail: { owner, id } }));
	return null;
}

export async function removePortrait(owner: string, id: string): Promise<string | null> {
	const { error } = await supabase().storage.from(BUCKET).remove([portraitPath(owner, id)]);
	if (error) return 'Portrait removal failed. Check your connection and try again.';
	await (await cache())?.delete(cacheKey(owner, id));
	window.dispatchEvent(new CustomEvent('portrait-changed', { detail: { owner, id } }));
	return null;
}

export async function clearPortraitCaches() {
	if (typeof caches !== 'undefined') await caches.delete(CACHE).catch(() => false);
}
