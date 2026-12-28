import type { BrowserContext, Page } from '@playwright/test';

// Campaign pages live at /campaigns/<id>/… and open only once membership is
// known (#214). `openAs` makes a test's fake Supabase answer the campaign
// gate's two reads for one campaign and remembers it as last opened, so old
// addresses (/map, /lore/…) redirect to it too. Registered on the page (or
// context) after the test's own fake, so it answers these two reads first.

export const VOYAGE = '00000000-0000-4000-8000-000000000001';

/** A campaign page's address: `campaignUrl('map')`, `campaignUrl('lore/x', id)`. */
export const campaignUrl = (place = '', id = VOYAGE) => `/campaigns/${id}${place ? `/${place.replace(/^\//, '')}` : ''}`;

export async function openAs(
	target: Page | BrowserContext,
	{ id = VOYAGE, name = 'Voyage City', role = 'player' }: { id?: string; name?: string; role?: 'gm' | 'player' | null } = {}
) {
	await target.addInitScript(([id, name]) => {
		if (!localStorage.getItem('cybrdek:campaign')) localStorage.setItem('cybrdek:campaign', JSON.stringify({ id, name }));
	}, [id, name]);
	const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
	await target.route(/\/rest\/v1\/campaign_members\?(?=.*select=role(&|$))/, (route) => {
		const url = new URL(route.request().url());
		const mine = url.searchParams.get('campaign_id') === `eq.${id}`;
		return mine ? route.fulfill(json(role ? [{ role }] : [])) : route.fallback();
	});
	await target.route(/\/rest\/v1\/campaigns\?(?=.*select=name(&|$))/, (route) => {
		const url = new URL(route.request().url());
		return url.searchParams.get('id') === `eq.${id}` ? route.fulfill(json(role ? [{ name }] : [])) : route.fallback();
	});
}
