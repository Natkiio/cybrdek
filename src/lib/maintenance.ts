// Maintenance mode (#208): while MAINTENANCE=1 is set (Production only, in Vercel),
// every page request answers with this static page and a 503. Previews don't set
// the variable, so they work as normal. Launch = remove the variable and redeploy.
//
// The page is plain HTML because it's sent before any app code runs, so it can't
// load app.css. Its colours copy the values of --bg-0, --red, --label and --muted
// from src/app.css: the one place outside app.css that spells them out.

const RETRY_AFTER = '86400'; // a day: "come back later" for browsers and crawlers

/** The maintenance page. The notice is R. Talsorian's required Homebrew wording,
 *  the same as HomebrewNotice.svelte. */
export function maintenanceHtml(): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>CYBRDEK // OFFLINE</title>
<style>
	html { color-scheme: dark; }
	body {
		margin: 0;
		min-height: 100vh;
		display: grid;
		place-items: center;
		background: #050505;
		color: #c8c8c8;
		font-family: 'Share Tech Mono', ui-monospace, Menlo, Consolas, monospace;
		line-height: 1.5;
	}
	main { width: min(100%, 34rem); padding: 1.5rem; box-sizing: border-box; overflow-wrap: anywhere; }
	.brand { color: #ff1f4b; letter-spacing: 0.08em; font-size: 0.85rem; margin: 0 0 1.5rem; }
	h1 { color: #ff1f4b; font-size: 1.6rem; letter-spacing: 0.1em; margin: 0 0 0.75rem; text-shadow: 0 0 12px rgba(255, 31, 75, 0.55); }
	p { margin: 0 0 1rem; }
	footer { margin-top: 2.5rem; font-size: 0.75rem; color: #8a8a8a; }
	a { color: inherit; }
</style>
</head>
<body>
<main>
	<p class="brand">CYBRDEK://</p>
	<h1>SYSTEM OFFLINE</h1>
	<p>Cybrdek is being rebuilt. Back soon.</p>
	<footer>Cybrdek is unofficial content provided under the
	<a href="https://rtalsoriangames.com/homebrew-content-policy/" rel="noreferrer">Homebrew Content Policy</a>
	of R. Talsorian Games and is not approved or endorsed by RTG. This content references materials
	that are the property of R. Talsorian Games and its licensees.</footer>
</main>
</body>
</html>
`;
}

/** What the server answers while maintenance is on: the page for browsers loading
 *  a page (GET/HEAD asking for HTML), plain text for anything else (form posts,
 *  fetches, API calls). HEAD gets the same
 *  status and headers with no body. Returns null when maintenance is off, so the
 *  request carries on as normal. */
export function maintenanceGate(on: boolean, request: Request): Response | null {
	if (!on) return null;

	const isRead = request.method === 'GET' || request.method === 'HEAD';
	const wantsHtml = isRead && (request.headers.get('accept') ?? '').includes('text/html');
	const headers = {
		'content-type': wantsHtml ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
		'cache-control': 'no-store',
		'retry-after': RETRY_AFTER
	};
	const body = request.method === 'HEAD' ? null : wantsHtml ? maintenanceHtml() : 'Cybrdek is offline for maintenance.\n';
	return new Response(body, { status: 503, headers });
}
