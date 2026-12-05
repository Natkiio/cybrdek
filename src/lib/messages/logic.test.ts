import { expect, it } from 'vitest';
import { newestMessages, unreadQueue, validateMessage, type CampaignMessage } from './logic.ts';

const message = (id: string, created_at: string, read_at: string | null = null): CampaignMessage => ({
	id, created_at, read_at, campaign_id: 'campaign', sender: 'gm', recipient: 'player',
	from_label: 'UNKNOWN NUMBER', body: 'Hello', image_path: null
});

it('validates message and image limits', () => {
	expect(validateMessage('', 'FROM', 'body')).toMatch(/player/);
	expect(validateMessage('player', ' ', 'body')).toMatch(/FROM/);
	expect(validateMessage('player', 'FROM', ' ')).toMatch(/Message/);
	expect(validateMessage('player', 'FROM', 'body', { type: 'text/plain', size: 10 })).toMatch(/PNG/);
	expect(validateMessage('player', 'FROM', 'body', { type: 'image/png', size: 2 * 1024 * 1024 })).toBeNull();
});

it('queues unread transmissions oldest first without changing the source', () => {
	const earlier = message('a', '2026-01-01');
	const later = message('b', '2026-02-01');
	const read = message('c', '2026-03-01', '2026-03-02');
	const source = [later, read, earlier];
	expect(unreadQueue(source)).toEqual([earlier, later]);
	expect(newestMessages(source)).toEqual([read, later, earlier]);
	expect(source).toEqual([later, read, earlier]);
});
