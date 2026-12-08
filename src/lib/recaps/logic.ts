// #83: session recaps and the campaign timeline. Pure logic, no network.

export const MAX_RECAP_TITLE = 120;
export const MAX_RECAP_BODY = 4000;

export interface Recap {
	id: string;
	campaign_id: string;
	author: string | null;
	session_date: string; // YYYY-MM-DD, the day the session was played
	title: string;
	body: string;
	created_at: string;
	updated_at: string;
}

/** What the GM edits; the database fills in the rest. */
export type RecapDraft = Pick<Recap, 'session_date' | 'title' | 'body'>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A problem with a draft in plain words, or null when it can be saved. */
export function validateRecap(draft: RecapDraft): string | null {
	const title = draft.title.trim();
	if (!title) return 'Give this recap a title.';
	if (title.length > MAX_RECAP_TITLE) return `Keep the title under ${MAX_RECAP_TITLE} characters.`;
	if (draft.body.length > MAX_RECAP_BODY) return `Keep the recap under ${MAX_RECAP_BODY} characters.`;
	if (!DATE.test(draft.session_date) || Number.isNaN(Date.parse(`${draft.session_date}T00:00:00Z`))) return 'Pick the session date.';
	return null;
}

/** Oldest session first; recaps from the same day keep the order they were written. */
export function chronological(recaps: readonly Recap[]): Recap[] {
	return [...recaps].sort((a, b) =>
		a.session_date.localeCompare(b.session_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
	);
}

/** Today in the reader's own time zone, as the database's date format. */
export function localToday(now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "2026-12-05" → "5 Dec 2026", without the time zone shifting the day. */
export function formatSessionDate(date: string, locale?: string): string {
	const parsed = new Date(`${date}T12:00:00Z`);
	if (Number.isNaN(parsed.getTime())) return date;
	return parsed.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Append a [[lore link]] to a body, on its own line when the body has text. */
export function appendLoreLink(body: string, title: string): string {
	const link = `[[${title.replace(/[[\]|]/g, '')}]]`;
	if (!body.trim()) return link;
	return /\s$/.test(body) ? `${body}${link}` : `${body} ${link}`;
}
