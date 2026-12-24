// Old addresses (#214): /map, /lore/<entry>, /campaigns/stash and the rest
// moved under /campaigns/<id>. Send them to the campaign last opened on this
// device (the browser knows which), keeping the rest of the address. Anything
// else that matched no page is still a 404.
import { error, redirect } from '@sveltejs/kit';
import { lastOpened } from '#lib/campaigns/current.svelte.ts';
import { legacyPlace, legacyTarget } from '#lib/campaigns/paths.ts';

export const ssr = false;

export function load({ url }: { url: URL }) {
	if (legacyPlace(url.pathname) === null) error(404, 'Not found');
	redirect(307, legacyTarget(url, lastOpened()?.id ?? null));
}
