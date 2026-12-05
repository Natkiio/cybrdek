export const MAX_TITLE = 120;
export const MAX_BODY = 20_000;

export interface JournalEntry {
	id: string;
	owner: string;
	title: string;
	body: string;
	created_at: string;
	updated_at: string;
	campaign_id: string | null;
	shared_with_gm: boolean;
}

export function validateEntry(title: string, body: string): string | null {
	if (!title.trim()) return 'Give this entry a title.';
	if (title.length > MAX_TITLE) return `Keep the title under ${MAX_TITLE} characters.`;
	if (body.length > MAX_BODY) return `Keep the entry under ${MAX_BODY} characters.`;
	return null;
}

export function newestFirst(entries: readonly JournalEntry[]): JournalEntry[] {
	return [...entries].sort((a, b) =>
		b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)
	);
}

export function filterCampaign(entries: readonly JournalEntry[], campaignId: string | null): JournalEntry[] {
	return campaignId ? entries.filter((entry) => entry.campaign_id === campaignId) : [...entries];
}
