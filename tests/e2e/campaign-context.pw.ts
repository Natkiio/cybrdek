import { openSection } from './sheet.ts';
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signedIn } from './signed-in.ts';

const id = 'c0000000-0000-4000-8000-000000000001';

test('private Dice never queues a campaign roll after a campaign was opened', async ({ context, page }) => {
	await signedIn(context);
	await page.addInitScript(id => localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name: 'Previous crew' })), id);
	await page.goto('/dice');
	await page.getByLabel('Dice expression').fill('1d6');
	await page.getByRole('button', { name: 'ROLL', exact: true }).click();
	await expect(page.locator('.rolls li').first()).toBeVisible();
	expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cybrdek:pending-rolls') ?? '[]'))).toEqual([]);
});

test('worker upgrade keeps campaign data and serves a legacy bookmark and a new lore URL offline', async ({ page, context, baseURL }) => {
	await signedIn(context);
	// Start with an installed worker and the previous cache layout, then let the
	// real production worker take over at the same origin.
	let upgrading = false;
	const server = createServer(async (req, res) => {
		try {
			if (!upgrading) {
				if (req.url === '/service-worker.js') {
					res.setHeader('content-type', 'text/javascript');
					res.end("self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))");
				} else res.end('<!doctype html><title>Previous install</title>');
				return;
			}
			const upstream = await fetch(new URL(req.url!, baseURL));
			res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream' });
			res.end(Buffer.from(await upstream.arrayBuffer()));
		} catch { res.writeHead(502).end(); }
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
	try {
		await page.goto(origin);
		await page.evaluate(async id => {
			await navigator.serviceWorker.register('/service-worker.js');
			await navigator.serviceWorker.ready;
			await caches.open('cybrdek-before-routes');
			const maps = await caches.open('cybrdek-campaign-maps');
			await maps.put('/saved-map', new Response('map'));
			localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name: 'Crew' }));
			localStorage.setItem('cybrdek:offline-membership:runner:' + id, 'player');
			localStorage.setItem('cybrdek.lore.v1:' + id + ':runner', JSON.stringify([{id:'tower',slug:'tower',title:'Tower',type:'location',summary:'',body:'Cached lore',visible:true}]));
		}, id);
		upgrading = true;
		await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
		await expect.poll(() => page.evaluate(() => caches.has('cybrdek-before-routes'))).toBe(false);
		expect(await page.evaluate(async () => (await (await caches.open('cybrdek-campaign-maps')).match('/saved-map'))?.text())).toBe('map');
		await context.route(/supabase\.co/, route => route.abort('internetdisconnected'));
		await context.setOffline(true);
		for (const path of ['/lore/tower', '/campaigns/' + id + '/lore/tower']) {
			await page.goto(origin + path);
			await expect(page).toHaveURL(origin + '/campaigns/' + id + '/lore/tower');
			await expect(page.getByRole('heading', { name: 'Tower', exact: true })).toBeVisible({timeout:15000});
		}
	} finally {
		server.closeAllConnections();
		await new Promise<void>(resolve => server.close(() => resolve()));
	}
});

test('a sheet uses its assigned campaign for stash after visiting a different crew', async ({ context, page }) => {
	const other = 'c0000000-0000-4000-8000-000000000002';
	await signedIn(context);
	await context.route('**/rest/v1/characters?**', route => {
		const url = new URL(route.request().url());
		if (url.searchParams.get('select') !== 'campaign_id') return route.fallback();
		expect(url.searchParams.get('user_id')).toBe('eq.runner');
		expect(url.searchParams.get('id')).toBe('eq.kay');
		return route.fulfill({ json: { campaign_id: other } });
	});
	await page.goto('/characters');
	await page.getByRole('heading', { name: 'CHARACTERS', exact: true }).waitFor();
	await page.evaluate(async id => {
		localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name: 'Previous crew' }));
		await new Promise<void>((resolve, reject) => {
			const open = indexedDB.open('cybrdek');
			open.onsuccess = () => {
				const tx = open.result.transaction('characters', 'readwrite');
				tx.objectStore('characters').put({ id: 'kay', rulesetId: 'cyberpunk-red', name: 'Kay',
					stats: {INT:6, REF:8, DEX:7, TECH:5, COOL:7, WILL:6, LUCK:5, MOVE:6, BODY:7, EMP:5},
					skills: {}, extra: { role: 'fixer' }, updatedAt: Date.now() });
				tx.oncomplete = () => { open.result.close(); resolve(); };
				tx.onerror = () => reject(tx.error);
			};
			open.onerror = () => reject(open.error);
		});
	}, id);
	await page.goto('/characters/kay');
	await openSection(page, 'MONEY & RENT');
	await expect(page.getByRole('link', {name:'PARTY STASH'})).toHaveAttribute('href', '/campaigns/' + other + '/stash');
});
