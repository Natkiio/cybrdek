export type Answer = 'in' | 'maybe' | 'out';
export interface Session { id: string; campaign_id: string; starts_at: string; note: string }
export interface Rsvp { session_id: string; user_id: string; answer: Answer }
export interface Member { user_id: string; display_name: string | null; role: 'gm' | 'player' }

const HOUR = 60 * 60 * 1000;

/** Keep a session visible for six hours after its scheduled start. */
export function nextSession(sessions: readonly Session[], now = Date.now()): Session | null {
	return sessions.filter(s => new Date(s.starts_at).getTime() > now - 6 * HOUR)
		.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0] ?? null;
}

export function relativeLabel(startsAt: string, now = new Date()): string {
	const start = new Date(startsAt);
	if (start.getTime() <= now.getTime()) return 'NOW';
	if (start.toDateString() === now.toDateString()) return 'TODAY';
	const days = (Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())
		- Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / (24 * HOUR);
	return `IN ${days} ${days === 1 ? 'DAY' : 'DAYS'}`;
}

export function tally(members: readonly Member[], answers: readonly Rsvp[]) {
	const players = members.filter(m => m.role === 'player');
	const byUser = new Map(answers.map(a => [a.user_id, a.answer]));
	const counts = { in: 0, maybe: 0, out: 0, noAnswer: 0 };
	const names: Record<Answer | 'noAnswer', string[]> = { in: [], maybe: [], out: [], noAnswer: [] };
	for (const member of players) {
		const answer = byUser.get(member.user_id) ?? 'noAnswer';
		if (answer === 'noAnswer') counts.noAnswer++;
		else counts[answer]++;
		names[answer].push(member.display_name || 'Player');
	}
	return { counts, names };
}
