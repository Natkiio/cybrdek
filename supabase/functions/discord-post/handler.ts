// Post to a campaign's Discord (#86). Pure, so Vitest can test it; index.ts
// wires in Supabase. The caller's JWT is verified here, then the database
// decides whether that user may post this (discord_prepare, which browsers
// can't call); only then is the secret webhook looked up and used.

export interface Prepared {
	delivery: string;
	kind: 'test' | 'roll';
	campaign: string;
	roller?: string;
	label?: string;
	rollKind?: string;
	result?: { rolls: number[]; modifier: number; total: number };
}

export interface DiscordDeps {
	/** The signed-in user the JWT belongs to, or null if it isn't valid. */
	userOf(jwt: string): Promise<string | null>;
	/** Service role, for that user: checks and records the post. Throws { code } if refused. */
	prepare(user: string, campaign: string, kind: string, source: string | null): Promise<Prepared>;
	/** Service role: the webhook URL for a waiting delivery, or null. */
	target(delivery: string): Promise<string | null>;
	finish(delivery: string, ok: boolean, http: number): Promise<void>;
	/** POST the JSON to the webhook; returns the HTTP status (0 if it never answered). */
	send(url: string, payload: unknown): Promise<number>;
}

const CORS = {
	'Access-Control-Allow-Origin': '*', // the caller's JWT is the credential; no cookies
	'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
	'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

export const MESSAGES = {
	badRequest: 'Say which campaign and what to post.',
	signIn: 'Sign in first.',
	notAllowed: "You can't post that.",
	notConnected: 'Discord is not connected for this campaign.',
	already: 'That roll is on Discord already, or still being posted. Check the channel.',
	notFound: 'You can only post your own shared rolls.',
	tooMany: 'Too many posts. Wait a few minutes.',
	discordFailed: "Discord didn't take the post. Check the webhook still exists.",
	failed: 'Could not post to Discord. Try again.'
} as const;

const REFUSALS: Record<string, [number, string]> = {
	'42501': [403, MESSAGES.notAllowed],
	P0008: [409, MESSAGES.notConnected],
	P0007: [409, MESSAGES.already],
	P0002: [404, MESSAGES.notFound],
	P0006: [429, MESSAGES.tooMany]
};

const reply = (status: number, body?: unknown) =>
	new Response(body === undefined ? null : JSON.stringify(body), {
		status,
		headers: { ...CORS, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }
	});

/** Text from players goes out as plain text: no formatting tricks, no links that embed. */
export function plain(text: string, max = 200): string {
	const cut = text.length > max ? `${text.slice(0, max - 1)}…` : text;
	return cut.replace(/[\\*_~`|>#[\]()<@:]/g, (c) => `\\${c}`).replace(/\s+/g, ' ').trim();
}

/** The Discord message for a prepared post. Mentions are switched off in the payload too. */
export function message(p: Prepared): { username: string; content: string; allowed_mentions: { parse: never[] } } {
	let content: string;
	if (p.kind === 'roll' && p.result) {
		// The database only passes whole numbers, and this keeps it that way.
		const num = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) ? String(n) : '?');
		const mod = typeof p.result.modifier === 'number' && Number.isInteger(p.result.modifier) && p.result.modifier
			? ` ${p.result.modifier > 0 ? '+' : '−'} ${Math.abs(p.result.modifier)}` : '';
		content = `🎲 **${plain(p.roller ?? 'Player', 80)}** rolled **${plain(p.label ?? 'a roll')}**: **${num(p.result.total)}**` +
			`  (${p.result.rolls.map(num).join(', ')}${mod})`;
	} else {
		content = `Cybrdek is connected to **${plain(p.campaign, 80)}**. Rolls shared from the app will show up here.`;
	}
	return { username: 'Cybrdek', content: content.slice(0, 2000), allowed_mentions: { parse: [] } };
}

export async function handle(req: Request, deps: DiscordDeps): Promise<Response> {
	if (req.method === 'OPTIONS') return reply(204);
	if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
	const jwt = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1];
	if (!jwt) return reply(401, { error: MESSAGES.signIn });

	let body: Record<string, unknown>;
	try {
		body = ((await req.json()) ?? {}) as Record<string, unknown>;
	} catch {
		return reply(400, { error: MESSAGES.badRequest });
	}
	const { campaign, kind, source } = body;
	if (typeof campaign !== 'string' || (kind !== 'test' && kind !== 'roll') || (source !== undefined && source !== null && typeof source !== 'string'))
		return reply(400, { error: MESSAGES.badRequest });

	let prepared: Prepared;
	try {
		const user = await deps.userOf(jwt);
		if (!user) return reply(401, { error: MESSAGES.signIn });
		prepared = await deps.prepare(user, campaign, kind, (source as string | null | undefined) ?? null);
	} catch (e) {
		const [status, error] = REFUSALS[(e as { code?: string })?.code ?? ''] ?? [500, MESSAGES.failed];
		return reply(status, { error });
	}

	let ok = false;
	let http = 0;
	try {
		const url = await deps.target(prepared.delivery);
		if (!url) return reply(409, { error: MESSAGES.notConnected });
		http = await deps.send(url, message(prepared));
		ok = http >= 200 && http < 300;
	} catch {
		ok = false;
	} finally {
		// Always settle the delivery, so a failed post can be retried.
		await deps.finish(prepared.delivery, ok, http).catch(() => {});
	}
	return ok ? reply(200, { ok: true }) : reply(502, { error: MESSAGES.discordFailed });
}
