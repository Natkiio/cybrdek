// Markdown → safe HTML for an entry body (browser only: DOMPurify needs a DOM).

import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { resolveWikilinks } from './links.ts';

/**
 * Render a body. [[links]] become links only for entries in `known`, to
 * `<base>/<slug>` (the campaign's lore, /campaigns/<id>/lore since #214); the
 * HTML is then sanitised, so even GM-typed HTML can't run scripts in a player's app.
 */
export function renderBody(body: string, known: ReadonlySet<string>, base: string): string {
	const html = marked.parse(resolveWikilinks(body, known, base), { async: false, gfm: true, breaks: true });
	return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}
