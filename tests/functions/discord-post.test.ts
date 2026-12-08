// The discord-post Edge Function's logic, with fake Supabase and Discord.
import { describe, expect, it, vi } from 'vitest';
import { handle, message, MESSAGES, plain, type DiscordDeps, type Prepared } from '../../supabase/functions/discord-post/handler.ts';

const HOOK = 'https://discord.com/api/webhooks/1/secret';
const rolled: Prepared = { delivery: 'd1', kind: 'roll', campaign: 'Table', roller: 'Kai', label: 'Handgun', rollKind: 'skill',
	result: { rolls: [7], modifier: 10, total: 17 } };
const post = (body: unknown, auth = 'Bearer user-jwt') =>
	new Request('https://x.supabase.co/functions/v1/discord-post', {
		method: 'POST', headers: auth ? { Authorization: auth } : {}, body: typeof body === 'string' ? body : JSON.stringify(body)
	});
function deps(over: Partial<DiscordDeps> = {}) {
	return {
		userOf: vi.fn(async (jwt: string) => (jwt === 'user-jwt' ? 'u1' : null)),
		prepare: vi.fn(async () => rolled),
		target: vi.fn(async () => HOOK),
		finish: vi.fn(async () => {}),
		send: vi.fn(async () => 204),
		...over
	} satisfies DiscordDeps;
}

describe('discord-post', () => {
	it('verifies the caller, then posts with mentions off and records success', async () => {
		const d = deps();
		const res = await handle(post({ campaign: 'c1', kind: 'roll', source: 'r1' }), d);
		expect(res.status).toBe(200);
		expect(d.userOf).toHaveBeenCalledWith('user-jwt');
		expect(d.prepare).toHaveBeenCalledWith('u1', 'c1', 'roll', 'r1');
		expect(d.send).toHaveBeenCalledWith(HOOK, {
			username: 'Cybrdek', content: '🎲 **Kai** rolled **Handgun**: **17**  (7 + 10)', allowed_mentions: { parse: [] }
		});
		expect(d.finish).toHaveBeenCalledWith('d1', true, 204);
	});

	it('sends nothing when the database refuses, and never reveals the webhook', async () => {
		for (const [code, status, error] of [['42501', 403, MESSAGES.notAllowed], ['P0007', 409, MESSAGES.already],
			['P0006', 429, MESSAGES.tooMany], ['P0008', 409, MESSAGES.notConnected], ['XX000', 500, MESSAGES.failed]] as const) {
			const d = deps({ prepare: vi.fn(async () => { throw { code }; }) });
			const res = await handle(post({ campaign: 'c1', kind: 'roll', source: 'r1' }), d);
			expect(res.status).toBe(status);
			const text = await res.text();
			expect(JSON.parse(text)).toEqual({ error });
			expect(text).not.toContain('discord.com');
			expect(d.target).not.toHaveBeenCalled();
			expect(d.send).not.toHaveBeenCalled();
		}
	});

	it('marks the delivery failed when Discord refuses or never answers, so it can be retried', async () => {
		for (const send of [vi.fn(async () => 404), vi.fn(async () => { throw new Error('timeout'); })]) {
			const d = deps({ send });
			const res = await handle(post({ campaign: 'c1', kind: 'roll', source: 'r1' }), d);
			expect(res.status).toBe(502);
			expect(d.finish).toHaveBeenCalledWith('d1', false, expect.any(Number));
		}
	});

	it('needs a signed-in caller and a well-formed request', async () => {
		expect((await handle(post({ campaign: 'c1', kind: 'test' }, ''), deps())).status).toBe(401);
		const forged = deps();
		expect((await handle(post({ campaign: 'c1', kind: 'test' }, 'Bearer forged'), forged)).status).toBe(401);
		expect(forged.prepare).not.toHaveBeenCalled();
		expect((await handle(post('not json'), deps())).status).toBe(400);
		expect((await handle(post({ campaign: 'c1', kind: 'everyone' }), deps())).status).toBe(400);
		expect((await handle(new Request('https://x/', { method: 'GET' }), deps())).status).toBe(405);
	});
});

describe('message text', () => {
	it('neutralises formatting, pings and links from player text', () => {
		expect(plain('@everyone **bold** [link](http://x)')).toBe('\\@everyone \\*\\*bold\\*\\* \\[link\\]\\(http\\://x\\)');
		expect(plain('x'.repeat(300)).length).toBeLessThanOrEqual(200);
		expect(message({ ...rolled, label: '@here <@123>' }).content).toContain('\\@here \\<\\@123\\>');
		expect(message({ delivery: 'd', kind: 'test', campaign: 'Table' }).content).toBe(
			'Cybrdek is connected to **Table**. Rolls shared from the app will show up here.');
		expect(message({ ...rolled, result: { rolls: [3, 4], modifier: -2, total: 5 } }).content).toContain('(3, 4 − 2)');
		// Dice are numbers only, even if something else got into a stored roll.
		const odd = { rolls: ['**bold**', '[click](https://example.com)', 5], modifier: '@everyone', total: '[x](y)' } as never;
		expect(message({ ...rolled, result: odd }).content).toBe('🎲 **Kai** rolled **Handgun**: **?**  (?, ?, 5)');
	});
});
