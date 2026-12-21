import { describe, expect, it } from 'vitest';
import { maintenanceGate, maintenanceHtml } from '#lib/maintenance.ts';

const page = (path: string, method = 'GET') =>
	new Request(`https://cybrdek.example${path}`, { method, headers: { accept: 'text/html,application/xhtml+xml' } });

describe('maintenanceGate', () => {
	it('lets every request through when maintenance is off', () => {
		expect(maintenanceGate(false, page('/'))).toBeNull();
		expect(maintenanceGate(false, page('/characters'))).toBeNull();
	});

	it.each(['/', '/characters', '/account', '/characters/new'])('answers %s with the 503 page', async (path) => {
		const res = maintenanceGate(true, page(path))!;
		expect(res.status).toBe(503);
		expect(res.headers.get('content-type')).toContain('text/html');
		expect(res.headers.get('retry-after')).toBe('86400');
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.text()).toContain('SYSTEM OFFLINE');
	});

	it('answers non-page requests with a plain 503', async () => {
		const res = maintenanceGate(true, new Request('https://cybrdek.example/__data.json', { headers: { accept: '*/*' } }))!;
		expect(res.status).toBe(503);
		expect(res.headers.get('content-type')).toContain('text/plain');
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(res.headers.get('retry-after')).toBe('86400');
		expect(await res.text()).toContain('offline');
	});

	it('answers a POST with the plain 503, even when it asks for HTML', async () => {
		const res = maintenanceGate(true, page('/account', 'POST'))!;
		expect(res.status).toBe(503);
		expect(res.headers.get('content-type')).toContain('text/plain');
		expect(await res.text()).not.toContain('<html');
	});

	it('gives HEAD the same status and headers with no body', async () => {
		const get = maintenanceGate(true, page('/'))!;
		const head = maintenanceGate(true, page('/', 'HEAD'))!;
		expect(head.status).toBe(503);
		expect([...head.headers]).toEqual([...get.headers]);
		expect(head.body).toBeNull();
	});
});

describe('maintenanceHtml', () => {
	it('is a complete English page with a heading and the Homebrew notice', () => {
		const html = maintenanceHtml();
		expect(html).toContain('<html lang="en">');
		expect(html).toContain('<h1>SYSTEM OFFLINE</h1>');
		expect(html).toContain('Homebrew Content Policy');
		expect(html).toContain('not approved or endorsed by RTG');
		expect(html).toContain('<meta name="robots" content="noindex">');
	});
});
