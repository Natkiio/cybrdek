import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';

// Maintenance mode (#208). These tests run their own preview server, so they can
// restart the same address with MAINTENANCE=1, as the production rollout will.
// The shared server in playwright.config.ts has no flag: the rest of the suite
// passing is the check that previews are unaffected.

const PORT = 4179;
const ORIGIN = `http://127.0.0.1:${PORT}`;
let server: ChildProcess | undefined;

async function startServer(maintenance: boolean) {
	await stopServer();
	const env = { ...process.env };
	if (maintenance) env.MAINTENANCE = '1';
	else delete env.MAINTENANCE;
	server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' });
	// Wait until it answers (any status: maintenance answers 503).
	for (let i = 0; i < 100; i++) {
		try {
			await fetch(`${ORIGIN}/rules`);
			return;
		} catch {
			await new Promise((r) => setTimeout(r, 200));
		}
	}
	throw new Error('preview server did not start');
}

async function stopServer() {
	if (!server) return;
	const s = server;
	server = undefined;
	const exited = new Promise((r) => s.once('exit', r));
	s.kill();
	await exited;
	// Wait until the port is free again.
	for (let i = 0; i < 50; i++) {
		try {
			await fetch(`${ORIGIN}/rules`);
			await new Promise((r) => setTimeout(r, 100));
		} catch {
			return;
		}
	}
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
