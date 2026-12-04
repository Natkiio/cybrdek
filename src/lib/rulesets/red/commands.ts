import { parseDice } from '#lib/engine/notation.ts';
import type { ArmorLocation } from './gear.ts';

export type SheetCommand =
	| { kind: 'roll'; notation: string }
	| { kind: 'hit'; location: ArmorLocation; damage: number }
	| { kind: 'ip'; amount: number }
	| { kind: 'help' };

export type CommandParse = { ok: true; action: SheetCommand } | { ok: false; error: string };

/** Parse only; the sheet executes actions against the character in view. */
export function parseSheetCommand(input: string): CommandParse {
	const trimmed = input.trim();
	if (!trimmed) return { ok: false, error: 'Type a command. Try help.' };
	const [verb, ...args] = trimmed.split(/\s+/);
	switch (verb.toLowerCase()) {
		case 'help':
			return args.length ? { ok: false, error: 'Use help by itself.' } : { ok: true, action: { kind: 'help' } };
		case 'roll': {
			const notation = args.join('');
			const parsed = parseDice(notation);
			return parsed.ok ? { ok: true, action: { kind: 'roll', notation } } : { ok: false, error: parsed.error };
		}
		case 'hit': {
			if (args.length !== 2 || !['head', 'body'].includes(args[0]?.toLowerCase()))
				return { ok: false, error: 'Use hit <head|body> <damage>, e.g. hit body 12.' };
			const damage = Number(args[1]);
			if (!/^\d+$/.test(args[1]) || !Number.isSafeInteger(damage) || damage < 1)
				return { ok: false, error: 'Damage must be a positive whole number.' };
			return { ok: true, action: { kind: 'hit', location: args[0].toLowerCase() as ArmorLocation, damage } };
		}
		case 'ip': {
			if (args.length !== 1 || !/^[+-]\d+$/.test(args[0]))
				return { ok: false, error: 'Use ip +N or ip -N, e.g. ip +20.' };
			const amount = Number(args[0]);
			if (!Number.isSafeInteger(amount) || amount === 0)
				return { ok: false, error: 'IP change must be a nonzero whole number.' };
			return { ok: true, action: { kind: 'ip', amount } };
		}
		default:
			return { ok: false, error: `Unknown command "${verb}". Try help.` };
	}
}
