import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('local critical rolls beep only after opting in, and the choice survives reload', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.addInitScript(() => {
		const calls: string[] = [];
		(window as typeof window & { __beeps: string[] }).__beeps = calls;
		Object.defineProperty(window, 'AudioContext', { configurable: true, value: class {
			currentTime = 0;
			state = 'running';
			destination = {};
			createOscillator() {
				return { type: '', frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} },
					connect() {}, start() { calls.push(this.type); }, stop() {} };
			}
			createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
		} });
	});
	await page.goto('/characters');
	await expect(page.getByRole('heading', { name: 'CHARACTERS' })).toBeVisible();
	await page.evaluate(() => new Promise<void>((resolve, reject) => {
		const request = indexedDB.open('cybrdek');
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const tx = request.result.transaction('characters', 'readwrite');
			tx.objectStore('characters').put({ id: 'sound-test', name: 'Sound Test', rulesetId: 'cyberpunk-red',
				stats: { INT: 6, REF: 8, DEX: 7, TECH: 5, COOL: 7, WILL: 6, LUCK: 5, MOVE: 6, BODY: 7, EMP: 5 },
				skills: { handgun: 6 }, extra: { role: 'solo', roleRank: 4 }, updatedAt: Date.now() });
			tx.oncomplete = () => { request.result.close(); resolve(); };
			tx.onerror = () => reject(tx.error);
		};
	}));
	await page.goto('/characters/sound-test');
	await expect(page.getByRole('heading', { name: 'Sound Test', level: 1 })).toBeVisible();
	await page.getByRole('button', { name: /SKILLS$/ }).click();
	await page.evaluate(() => { Math.random = () => 0.99; });
	const stat = page.locator('button.stat').first();
	await stat.click();
	await expect(page.getByText('CRIT', { exact: true }).first()).toBeVisible();
	expect(await page.evaluate(() => (window as typeof window & { __beeps: string[] }).__beeps)).toEqual([]);

	await page.getByRole('button', { name: /FILE$/ }).click();
	await page.getByText('ROLL LOG SETTINGS', { exact: true }).click();
	const sound = page.getByRole('checkbox', { name: 'SOUND EFFECTS' });
	await expect(sound).not.toBeChecked();
	await sound.check();
	await page.getByRole('button', { name: /SKILLS$/ }).click();
	await stat.click();
	expect(await page.evaluate(() => (window as typeof window & { __beeps: string[] }).__beeps)).toEqual(['triangle']);
	await page.reload();
	await page.getByRole('button', { name: /FILE$/ }).click();
	await page.getByText('ROLL LOG SETTINGS', { exact: true }).click();
	await expect(page.getByRole('checkbox', { name: 'SOUND EFFECTS' })).toBeChecked();
	expect(await page.evaluate(() => localStorage.getItem('cybrdek:sound'))).toBe('1');
});
