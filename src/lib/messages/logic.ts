export const MAX_FROM_LABEL = 60;
export const MAX_MESSAGE = 5000;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];

export interface CampaignMessage {
	id: string;
	campaign_id: string;
	sender: string;
	recipient: string;
	from_label: string;
	body: string;
	image_path: string | null;
	created_at: string;
	read_at: string | null;
}

export function validateMessage(recipient: string, from: string, body: string, image?: Pick<File, 'size' | 'type'> | null): string | null {
	if (!recipient) return 'Choose a player.';
	if (!from.trim() || from.trim().length > MAX_FROM_LABEL) return `FROM must be 1–${MAX_FROM_LABEL} characters.`;
	if (!body.trim() || body.trim().length > MAX_MESSAGE) return `Message must be 1–${MAX_MESSAGE} characters.`;
	if (image && (!IMAGE_TYPES.includes(image.type) || image.size > MAX_IMAGE_BYTES)) return 'Choose a PNG, JPEG or WebP under 2 MB.';
	return null;
}

export const newestMessages = (messages: readonly CampaignMessage[]) => [...messages].sort((a, b) =>
	b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));

export const unreadQueue = (messages: readonly CampaignMessage[]) => [...messages]
	.filter((message) => !message.read_at)
	.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
