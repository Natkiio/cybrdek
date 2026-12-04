import { describe, expect, it } from 'vitest';
import { parseSheetCommand } from './commands.ts';

describe('parseSheetCommand', () => {
	it('returns typed roll, hit, IP, and help actions', () => {
		expect(parseSheetCommand(' roll 1d10 + 7 ')).toEqual({ ok: true, action: { kind: 'roll', notation: '1d10+7' } });
		expect(parseSheetCommand('HIT Head 12')).toEqual({ ok: true, action: { kind: 'hit', location: 'head', damage: 12 } });
		expect(parseSheetCommand('hit body 1')).toEqual({ ok: true, action: { kind: 'hit', location: 'body', damage: 1 } });
		expect(parseSheetCommand('ip +20')).toEqual({ ok: true, action: { kind: 'ip', amount: 20 } });
		expect(parseSheetCommand('ip -5')).toEqual({ ok: true, action: { kind: 'ip', amount: -5 } });
		expect(parseSheetCommand('help')).toEqual({ ok: true, action: { kind: 'help' } });
	});

	it('uses dice notation validation and gives plain errors', () => {
		expect(parseSheetCommand('roll 2d')).toEqual({ ok: false, error: "Expected a number after 'd'." });
		for (const input of ['', 'hit arm 4', 'hit head 0', 'hit body -2', 'hit head 2.5', 'ip 20', 'ip +0', 'ip -9007199254740992', 'help now', 'xyz']) {
			expect(parseSheetCommand(input).ok).toBe(false);
		}
	});
});
