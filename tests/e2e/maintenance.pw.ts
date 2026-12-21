import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';

// Maintenance mode (#208). These tests run their own preview server, so they can
// restart the same address with MAINTENANCE=1, as the production rollout will.
// The shared server in playwright.config.ts has no flag: the rest of the suite
// passing is the check that previews are unaffected.

const PORT = 4179;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const VITE = 'node_modules/vite/bin/vite.js';

type Server = { child: ChildProcess; exited: Promise<void>; hasExited: () => boolean };
let server: Server | undefined;

const answers = () => fetch(`${ORIGIN}/rules`).then(() => true, () => false);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function startServer(maintenance: boolean) {
	await stopServer();
	// Something else on the port would answer instead of our server: fail loudly.
	if (await answers()) throw new Error(`port ${PORT} is already in use`);

	const env = { ...process.env };
	if (maintenance) env.MAINTENANCE = '1';
	else delete env.MAINTENANCE;
	// Run Vite's own entry with this Node, so the process we stop is the one listening.
	const child = spawn(process.execPath, [VITE, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' });
	// Listen for exit from the start, so a child that dies early can't hang cleanup.
	let done = false;
	const exited = new Promise<void>((resolve) => {
		const finish = () => {
			done = true;
			resolve();
		};
		child.once('exit', finish);
		child.once('error', finish);
	});
	server = { child, exited, hasExited: () => done };

	for (let i = 0; i < 100; i++) {
		if (done) throw new Error('preview server exited before it was ready');
		if (await answers()) return; // any status: maintenance answers 503
		await sleep(200);
	}
	throw new Error('preview server did not start');
}

async function stopServer() {
	if (!server) return;
	const { child, exited, hasExited } = server;
	server = undefined;
	if (!hasExited()) child.kill();
	await exited;
	for (let i = 0; i < 50; i++) {
		if (!(await answers())) return;
		await sleep(100);
	}
	throw new Error(`port ${PORT} is still in use after stopping the server`);
}

test.describe.configure({ mode: 'serial' });
test.afterAll(stopServer);

test('a fresh visit gets the maintenance page, readable on a 320px phone', async ({ page }) => {
	await startServer(true);
	await page.setViewportSize({ width: 320, height: 640 });
	for (const path of ['/', '/characters/new']) {
		const res = await page.goto(`${ORIGIN}${path}`);
		expect(res?.status()).toBe(503);
		await expect(page.getByRole('heading', { level: 1, name: 'SYSTEM OFFLINE' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Homebrew Content Policy' })).toBeVisible();
	}
	await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
	const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflowX).toBeLessThanOrEqual(0);
});

test('an installed app shows maintenance online and keeps its offline copy', async ({ page, context }) => {
	// Before: the normal app, with its service worker controlling the page and the shell cached.
	await startServer(false);
	await page.goto(`${ORIGIN}/`);
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
		if (!navigator.serviceWorker.controller) {
			await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
		}
	});
	await page.reload();
	await expect(page.locator('header.bar')).toBeVisible();

	// Switch the same address to maintenance.
	await startServer(true);

	// Online reload: the worker passes the 503 page through.
	const res = await page.reload();
	expect(res?.status()).toBe(503);
	await expect(page.getByRole('heading', { level: 1, name: 'SYSTEM OFFLINE' })).toBeVisible();

	// Offline reload: the earlier copy of the app still opens (the 503 wasn't cached).
	await context.setOffline(true);
	await page.reload();
	await expect(page.locator('header.bar')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'SYSTEM OFFLINE' })).toHaveCount(0);
	await context.setOffline(false);
});
