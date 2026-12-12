import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './signed-in.ts';
import { openFold } from './sheet.ts';

// Being in the NET (#100, part 4): jack in and out, the floor you're on, saved
// running Boosters and the Meatspace risks.
const PLAYER = '10000000-0000-4000-8000-000000000002';

async function seed(page: Page, extraGear: unknown[] = []) {
	await page.goto('/characters');
	await expect(page.getByRole('heading').first()).toBeVisible();
	await page.evaluate(
		(extraGear) =>
			new Promise<void>((resolve, reject) => {
				const req = indexedDB.open('cybrdek');
				req.onerror = () => reject(req.error);
				req.onsuccess = () => {
					const db = req.result;
					const tx = db.transaction('characters', 'readwrite');
					tx.objectStore('characters').put({
						id: 'runner', name: 'Runner', rulesetId: 'cyberpunk-red',
						stats: { INT: 6, REF: 7, DEX: 6, TECH: 5, COOL: 6, WILL: 6, LUCK: 6, MOVE: 6, BODY: 6, EMP: 5 }, skills: {},
						extra: {
							role: 'netrunner', roleRank: 4, humanity: 50,
							gear: [
								{ id: 'deck', kind: 'item', name: 'Cyberdeck', quantity: 1, cyberdeck: { quality: 'standard', hardware: [], programs: [{ id: 'p1', defId: 'worm', loaded: true }] } },
								...extraGear
							]
						},
						updatedAt: Date.now()
					});
					tx.oncomplete = () => { db.close(); resolve(); };
					tx.onerror = () => reject(tx.error);
				};
			}),
		extraGear
	);
	await page.goto('/characters/runner');
	await expect(page.getByRole('heading', { name: 'Runner', exact: true, level: 1 })).toBeVisible();
}

/** The run as saved on the device, so a reload doesn't race the save. */
const savedRun = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<{ spent?: number; running?: string[] } | undefined>((resolve) => {
				const req = indexedDB.open('cybrdek');
				req.onsuccess = () => {
					const get = req.result.transaction('characters').objectStore('characters').get('runner');
					get.onsuccess = () => {
						req.result.close();
						resolve(get.result?.extra?.netRun);
					};
				};
			})
	);

test('offline: jack in, go deeper, the run and running Boosters survive a reload, and an unsafe Jack Out resets them', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await seed(page);
	await openFold(page, 'IN THE NET');
	await expect(page.locator('.status')).toHaveText('NOT JACKED IN');
	await page.getByRole('button', { name: 'JACK IN' }).click();
	await expect(page.locator('.status')).toHaveText(/JACKED IN · Floor 1/);
	// No Virtuality Goggles: the runner is out cold in Meatspace.
	const risks = page.getByRole('list', { name: 'Meatspace risks' });
	await expect(risks).toContainText('Unconscious');
	// The real danger is the red alert; the standing reminders are quiet.
	await expect(risks.locator('li.danger')).toContainText('Unconscious');
	await expect(risks.locator('li.danger')).toHaveCount(1);
	await page.getByRole('button', { name: '▼ DOWN' }).click();
	await page.getByRole('button', { name: '▼ DOWN' }).click();
	await expect(page.locator('.status')).toHaveText(/Floor 3/);

	await openFold(page, 'INTERFACE');
	await page.getByRole('group', { name: 'BOOSTERS RUNNING' }).getByLabel('Worm').check();
	await expect(page.getByRole('button', { name: 'Roll Backdoor' })).toContainText('+6');
	await expect.poll(async () => (await savedRun(page))?.running).toEqual(['worm']);

	await page.reload();
	await expect(page.getByRole('group', { name: 'Status' }).getByRole('button', { name: /NET/ })).toContainText('Floor 3');
	await expect(page.getByRole('group', { name: 'BOOSTERS RUNNING' }).getByLabel('Worm')).toBeChecked();

	await page.getByRole('button', { name: 'LEFT RANGE' }).click();
	await expect(page.locator('.notice')).toContainText('Black ICE');
	await expect(page.locator('.status')).toHaveText('NOT JACKED IN');
	await expect(page.getByRole('group', { name: 'BOOSTERS RUNNING' }).getByLabel('Worm')).not.toBeChecked();
	await expect(page.getByRole('button', { name: 'Roll Backdoor' })).toContainText('+4');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('signed in: run a revealed campaign Architecture floor by floor', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await page.context().addInitScript((user) => {
		localStorage.setItem(
			'sb-hntlvhspyllaaidvxlox-auth-token',
			JSON.stringify({
				access_token: 'token', refresh_token: 'refresh', token_type: 'bearer',
				expires_at: Math.floor(Date.now() / 1000) + 3600,
				user: { id: user, email: 'player@example.com', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }
			})
		);
	}, PLAYER);
	// What the database sends a player: revealed floors only, no DVs, no GM notes.
	const view = {
		canManage: false,
		architectures: [{
			id: 'arch', revision: 1, name: 'Zetatech Relay',
			floors: [
				{ id: 'f1', label: 'Lobby', entries: [{ id: 'e1', type: 'password', name: 'Door Code', refId: null, playerText: 'A blinking keypad.' }] },
				{ id: 'f2', label: 'Vault', entries: [{ id: 'e2', type: 'file', name: 'Payroll', refId: null, playerText: '' }] }
			]
		}, {
			// A 100-character unbroken floor name must wrap inside its step on a phone.
			id: 'long', revision: 1, name: 'Long Names',
			floors: [
				{ id: 'l1', label: 'Lobby'.repeat(20), entries: [] },
				{ id: 'l2', label: 'Vault', entries: [] }
			]
		}]
	};
	await page.context().route(/supabase\.co/, (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(new URL(route.request().url()).pathname.endsWith('/rpc/campaign_net_architectures') ? view : route.request().url().includes('/rpc/') ? false : [])
		})
	);
	await seed(page, [{ id: 'g', kind: 'item', name: 'Virtuality Goggles', quantity: 1 }]);
	await openFold(page, 'IN THE NET');
	await page.locator('label.arch select').selectOption({ label: 'Zetatech Relay' });
	await page.getByRole('button', { name: 'JACK IN' }).click();
	await expect(page.locator('.status')).toHaveText(/JACKED IN · Zetatech Relay · Lobby/);
	const here = page.getByRole('list', { name: 'On this floor' });
	await expect(here).toContainText('Door Code');
	await expect(here).toContainText('A blinking keypad.');
	// The stairs: the current step is marked, a dark step hints at more below,
	// and the Password offers Backdoor right there, rolled into the log.
	const floors = page.getByRole('list', { name: 'Floors' });
	await expect(floors.locator('[aria-current="step"]')).toContainText('Lobby');
	await expect(floors.getByLabel('Deeper floors not revealed')).toBeVisible();
	await page.getByRole('button', { name: 'Roll Backdoor here' }).click();
	await expect(page.locator('.last-roll .label')).toHaveText('Backdoor (Interface)');
	await page.getByRole('button', { name: 'Vault' }).click();
	await expect(page.locator('.status')).toHaveText(/Vault/);
	await expect(here).toContainText('Payroll');
	await expect(floors.locator('[aria-current="step"]')).toContainText('Vault');
	await expect(page.getByRole('button', { name: 'Roll Eye-Dee here' })).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	// Goggles on: no Unconscious warning, but the range warning stays.
	const risks = page.getByRole('list', { name: 'Meatspace risks' });
	await expect(risks).not.toContainText('Unconscious');
	await expect(risks).toContainText('6 m/yds');
	await page.locator('label.arch select').selectOption({ label: 'Long Names' });
	await page.getByRole('list', { name: 'Floors' }).getByRole('button', { name: /Vault/ }).click();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	await page.getByRole('button', { name: 'JACK OUT' }).click();
	await expect(page.locator('.notice')).toContainText('resets');
});

test('a Booster unloaded after it was marked running stops counting, even after a reload', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await seed(page);
	await openFold(page, 'INTERFACE');
	await page.getByRole('group', { name: 'BOOSTERS RUNNING' }).getByLabel('Worm').check();
	await expect(page.getByRole('button', { name: 'Roll Backdoor' })).toContainText('+6');
	// Unload Worm straight in the saved character, as the CYBERDECK panel does.
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const req = indexedDB.open('cybrdek');
				req.onsuccess = () => {
					const tx = req.result.transaction('characters', 'readwrite');
					const store = tx.objectStore('characters');
					const get = store.get('runner');
					get.onsuccess = () => {
						const c = get.result;
						c.extra.gear[0].cyberdeck.programs[0].loaded = false;
						store.put(c);
					};
					tx.oncomplete = () => { req.result.close(); resolve(); };
					tx.onerror = () => reject(tx.error);
				};
			})
	);
	await page.reload();
	await expect(page.getByRole('group', { name: 'BOOSTERS RUNNING' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Roll Backdoor' })).toContainText('+4');
});

test('a deck with a Range Upgrade gives 8 m/yds of range', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await seed(page);
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const req = indexedDB.open('cybrdek');
				req.onsuccess = () => {
					const tx = req.result.transaction('characters', 'readwrite');
					const store = tx.objectStore('characters');
					const get = store.get('runner');
					get.onsuccess = () => {
						const c = get.result;
						c.extra.gear[0].cyberdeck.hardware = [{ id: 'h1', defId: 'range-upgrade' }];
						store.put(c);
					};
					tx.oncomplete = () => { req.result.close(); resolve(); };
					tx.onerror = () => reject(tx.error);
				};
			})
	);
	await page.reload();
	await openFold(page, 'IN THE NET');
	await expect(page.getByText(/within 8 m\/yds of an access point/)).toBeVisible();
	await page.getByRole('button', { name: 'JACK IN' }).click();
	await expect(page.getByRole('list', { name: 'Meatspace risks' })).toContainText('Stay within 8 m/yds');
});

test('NET Actions run out, END TURN refills them, and Jack Out climbs back to the top', async ({ page }) => {
	await page.context().route(/supabase\.co/, (route) => route.abort());
	await page.clock.install(); // step the climb ourselves
	await seed(page);
	await openFold(page, 'IN THE NET');
	await page.getByRole('button', { name: 'JACK IN' }).click(); // 1 of 3
	const pips = page.getByRole('img', { name: /NET Actions left this Turn/ });
	await expect(pips).toHaveAccessibleName('2 of 3 NET Actions left this Turn');
	await page.getByRole('button', { name: '▼ DOWN' }).click(); // moving is free
	await page.getByRole('button', { name: '▼ DOWN' }).click();
	await expect(pips).toHaveAccessibleName('2 of 3 NET Actions left this Turn');

	await openFold(page, 'INTERFACE');
	await page.getByRole('button', { name: 'Roll Backdoor' }).click(); // 2 of 3
	await page.getByRole('button', { name: 'Roll Zap' }).click(); // 3 of 3
	await expect(pips).toHaveAccessibleName('0 of 3 NET Actions left this Turn');
	await expect(page.getByText('No NET Actions left this Turn.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Roll Backdoor' })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'Roll Scanner' })).toBeEnabled(); // a Meat Action
	await expect(page.getByRole('group', { name: 'BOOSTERS RUNNING' }).getByLabel('Worm')).toBeDisabled();
	await expect(page.getByRole('button', { name: 'JACK OUT' })).toBeDisabled(); // Jack Out is a NET Action too

	await page.getByRole('button', { name: 'END TURN' }).click();
	await expect(pips).toHaveAccessibleName('3 of 3 NET Actions left this Turn');
	// Wait for the save to reach the device before reloading.
	await expect.poll(async () => (await savedRun(page))?.spent).toBe(0);
	await page.reload();
	await expect(page.getByRole('img', { name: /NET Actions left this Turn/ })).toHaveAccessibleName('3 of 3 NET Actions left this Turn');

	// From Floor 3 the marker climbs 3 → 2 → 1 before the run resets.
	const current = page.getByRole('list', { name: 'Floors' }).locator('[aria-current="step"]');
	await expect(current).toContainText('Floor 3');
	await page.getByRole('button', { name: 'JACK OUT' }).click(); // 1 of 3
	// The exit is saved straight away, so nothing more can be squeezed into the Turn:
	// INTERFACE rolls during the climb are ordinary rolls, not NET Actions.
	await expect(page.locator('.status')).toHaveText('NOT JACKED IN');
	await expect(page.getByText(/NET Actions? left this Turn/)).toHaveCount(0);
	await page.getByRole('button', { name: 'Roll Backdoor' }).click();
	await expect(pips).toHaveAccessibleName('2 of 3 NET Actions left this Turn');
	// Meanwhile the marker replays the climb 3 → 2 → 1, then the stairs go.
	await page.clock.runFor(160);
	await expect(current).toContainText('Floor 2');
	await page.clock.runFor(160);
	await expect(current).toContainText('Floor 1');
	await page.clock.runFor(160);
	await expect(page.getByRole('list', { name: 'Floors' })).toHaveCount(0);
	await expect(page.locator('.notice')).toContainText('resets');

	// Jacking back in the same Turn doesn't refill it: In + Out + In is the whole Turn.
	await page.getByRole('button', { name: 'JACK IN' }).click(); // 2 of 3
	await expect(pips).toHaveAccessibleName('1 of 3 NET Actions left this Turn');
	await page.getByRole('button', { name: 'JACK OUT' }).click(); // 3 of 3
	await expect(pips).toHaveAccessibleName('0 of 3 NET Actions left this Turn');
	await expect(page.getByRole('button', { name: 'JACK IN' })).toBeDisabled();
	await page.getByRole('button', { name: 'END TURN' }).click();
	await expect(page.getByRole('button', { name: 'JACK IN' })).toBeEnabled();
});

for (const width of [390, 1280]) {
	test(`runner takes an open fork and cannot jump to its sibling at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await signedIn(page.context(), PLAYER);
		const graph = {
			id: 'fork', revision: 1, name: 'Fork', entranceId: 'entry', lockedExits: ['left'],
			floors: [['entry', 'Entry'], ['left', 'Left'], ['right', 'Right'], ['end', 'End']]
				.map(([id, label]) => ({ id, label, entries: [] })),
			connections: [{ from: 'entry', to: 'left' }, { from: 'entry', to: 'right' }, { from: 'left', to: 'end' }]
		};
		let rejectRight = false;
		let rejected = 0;
		const accepted = { eb: 0, floorId: '' };
		let stored: Record<string, unknown> | null = null;
		await page.context().route(/supabase\.co/, (route) => {
			const req = route.request();
			const path = new URL(req.url()).pathname;
			let body: unknown = [];
			if (path.endsWith('/campaign_net_architectures')) body = { canManage: false, architectures: [graph] };
			else if (path.endsWith('/save_character')) {
				const save = req.postDataJSON();
				const extra = save.character_data.extra;
				if (rejectRight && extra.netRun?.floorId === 'right') {
					rejected++;
					return route.fulfill({ status: 400, json: { code: '23514', message: 'That floor is not reachable.' } });
				}
				accepted.eb = extra.eb ?? 0;
				accepted.floorId = extra.netRun?.floorId ?? '';
				stored = { id: save.character_id, data: save.character_data, updated_at: save.saved_at, deleted_at: null };
				body = save.saved_at;
			} else if (path.endsWith('/my_characters')) body = stored ? [stored] : [];
			else if (path.includes('/rpc/')) body = false;
			return route.fulfill({ json: body });
		});
		await seed(page);
		await openFold(page, 'IN THE NET');
		await page.locator('label.arch select').selectOption({ label: 'Fork' });
		await page.getByRole('button', { name: 'JACK IN', exact: true }).click();
		const stairs = page.getByRole('list', { name: 'Floors' });
		const floor = (label: string) => stairs.getByRole('button', { name: new RegExp(label + ' Nothing here$') });
		await expect(floor('Left')).toBeEnabled();
		await expect(floor('Right')).toBeEnabled();
		await expect(floor('End')).toBeDisabled();
		if (width === 390) {
			rejectRight = true;
			await floor('Right').click();
			await expect(page.getByText('The move was not confirmed.', { exact: false })).toBeVisible();
			await expect(floor('Entry')).toHaveAttribute('aria-current', 'step');
			await openFold(page, 'MONEY & RENT');
			await page.getByLabel('Amount of eb').fill('25');
			await page.getByRole('button', { name: 'GAIN', exact: true }).click();
			await expect.poll(() => ({ ...accepted })).toEqual({ eb: 25, floorId: 'entry' });
			expect(rejected).toBe(1);
			rejectRight = false;
			await openFold(page, 'IN THE NET');
		}
		await floor('Left').click();
		await expect(floor('Entry')).toBeEnabled();
		await expect(floor('Left')).toHaveAttribute('aria-current', 'step');
		await expect(floor('Right')).toBeDisabled();
		await expect(floor('End')).toBeDisabled();
		await expect(page.getByText('Deeper exits are blocked', { exact: false })).toBeVisible();
		await floor('Entry').click();
		await floor('Right').click();
		await expect(floor('Entry')).toBeEnabled();
		await expect(floor('Right')).toHaveAttribute('aria-current', 'step');
		await page.getByRole('button', { name: 'JACK OUT', exact: true }).click();
		await expect(stairs).toHaveCount(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	});
}
