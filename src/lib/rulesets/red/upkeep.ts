// Monthly living costs (#79): cash on hand, the housing and lifestyle a
// character pays for each month, and when the next payment is due.
//
// Players name and price their own costs, so no book prices ship with the app.
// Everything lives in the character's `extra` (`eb` and `upkeep`) so it syncs
// with the rest of the sheet. Dates are plain YYYY-MM-DD strings. "Today" is
// passed in, so the game calendar (#82) can supply the in-game date later.

/** One monthly cost, e.g. "Cube hotel" at 500 eb. */
export interface UpkeepCost {
	id: string;
	label: string;
	monthly: number; // whole eb per month
}

/** One payment or cash change, newest last. */
export interface MoneyEntry {
	date: string; // YYYY-MM-DD
	amount: number; // + gained, - spent
	note: string;
}

export interface Upkeep {
	costs: UpkeepCost[];
	paidUntil: string | null; // costs are covered up to (not including) this day
	log: MoneyEntry[];
}

export type DueStatus =
	| { kind: 'none' } // nothing to pay
	| { kind: 'unset' } // costs, but no paid-until date yet
	| { kind: 'paid'; days: number } // days left before it's due
	| { kind: 'due'; days: number }; // days overdue (0 = due today)

export const MAX_LABEL = 40;
export const MAX_COSTS = 10;
export const MAX_LOG = 20;
export const MAX_EB = 1_000_000_000;
/** Show the reminder this many days before the due date. */
export const REMIND_DAYS = 3;

export const EMPTY_UPKEEP: Upkeep = { costs: [], paidUntil: null, log: [] };

function isEb(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_EB;
}

/** A real calendar day written as YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const d = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function isCost(value: unknown): value is UpkeepCost {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.id === 'string' &&
		typeof v.label === 'string' &&
		v.label.trim().length > 0 &&
		v.label.length <= MAX_LABEL &&
		isEb(v.monthly)
	);
}

function isEntry(value: unknown): value is MoneyEntry {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		isDate(v.date) &&
		typeof v.amount === 'number' &&
		Number.isSafeInteger(v.amount) &&
		typeof v.note === 'string' &&
		v.note.length <= MAX_LABEL
	);
}

/** Cash on hand, read safely from a character's `extra`. */
export function ebOf(extra: Record<string, unknown>): number {
	return isEb(extra.eb) ? extra.eb : 0;
}

/** Monthly costs, read safely from a character's `extra`. Bad parts are dropped. */
export function upkeepOf(extra: Record<string, unknown>): Upkeep {
	const raw = extra.upkeep;
	if (typeof raw !== 'object' || raw === null) return EMPTY_UPKEEP;
	const v = raw as Record<string, unknown>;
	return {
		costs: Array.isArray(v.costs) ? v.costs.filter(isCost).slice(0, MAX_COSTS) : [],
		paidUntil: isDate(v.paidUntil) ? v.paidUntil : null,
		log: Array.isArray(v.log) ? v.log.filter(isEntry).slice(-MAX_LOG) : []
	};
}

export function monthlyTotal(upkeep: Upkeep): number {
	return upkeep.costs.reduce((sum, c) => sum + c.monthly, 0);
}

/** The same day next month, or the month's last day if it has no such day (31 Jan → 28 Feb). */
export function addMonth(date: string): string {
	const [y, m, d] = date.split('-').map(Number);
	const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // last day of next month
	return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Is a payment due on `today`? */
export function dueStatus(upkeep: Upkeep, today: string): DueStatus {
	if (monthlyTotal(upkeep) === 0) return { kind: 'none' };
	if (!upkeep.paidUntil) return { kind: 'unset' };
	const left = daysBetween(today, upkeep.paidUntil);
	return left > 0 ? { kind: 'paid', days: left } : { kind: 'due', days: 0 - left };
}

/** True when the sheet should nag: overdue, due today, or due within REMIND_DAYS. */
export function needsReminder(status: DueStatus): boolean {
	return status.kind === 'due' || (status.kind === 'paid' && status.days <= REMIND_DAYS);
}

/** Today's date in the player's own time zone. */
export function localToday(now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type MoneyResult = { ok: true; eb: number; upkeep: Upkeep } | { ok: false; reason: string };

function logged(upkeep: Upkeep, entry: MoneyEntry): MoneyEntry[] {
	return [...upkeep.log, entry].slice(-MAX_LOG);
}

/**
 * Pay one month of every cost out of cash. The month starts where the last
 * one ended, or today if nothing was paid yet.
 */
export function payMonth(eb: number, upkeep: Upkeep, today: string): MoneyResult {
	const total = monthlyTotal(upkeep);
	if (total === 0) return { ok: false, reason: 'No monthly costs to pay.' };
	if (total > eb) return { ok: false, reason: `Needs ${total} eb; you have ${eb}.` };
	const from = upkeep.paidUntil ?? today;
	const paidUntil = addMonth(from);
	return {
		ok: true,
		eb: eb - total,
		upkeep: { ...upkeep, paidUntil, log: logged(upkeep, { date: today, amount: -total, note: `Month to ${paidUntil}` }) }
	};
}

/** Gain (+) or spend (-) cash, with an optional note. Spending can't go below zero. */
export function changeCash(eb: number, upkeep: Upkeep, amount: number, note: string, today: string): MoneyResult {
	if (!Number.isSafeInteger(amount) || amount === 0) return { ok: false, reason: 'Enter a whole amount of eb.' };
	if (amount < 0 && -amount > eb) return { ok: false, reason: `Only ${eb} eb on hand.` };
	const next = eb + amount;
	if (next > MAX_EB) return { ok: false, reason: 'That is more eb than the sheet can hold.' };
	const text = note.trim().slice(0, MAX_LABEL) || (amount > 0 ? 'Gained' : 'Spent');
	return { ok: true, eb: next, upkeep: { ...upkeep, log: logged(upkeep, { date: today, amount, note: text }) } };
}

/** Check a cost the player typed. Returns the reason it can't be added, or null. */
export function costProblem(label: string, monthly: number | null, count: number): string | null {
	if (!label.trim()) return 'Name the cost, e.g. "Rent".';
	if (label.trim().length > MAX_LABEL) return `Keep the name under ${MAX_LABEL} characters.`;
	if (monthly === null || !isEb(monthly)) return 'Enter a whole eb amount per month.';
	if (count >= MAX_COSTS) return `Up to ${MAX_COSTS} costs.`;
	return null;
}
