import { describe, expect, it } from 'vitest';
import { readSoundEnabled, soundForRoll, SOUND_KEY, writeSoundEnabled } from './beep.ts';
import type { RollEntry } from '#lib/rolls/log.svelte.ts';

const entry = (die: number, kind: RollEntry['kind'] = 'skill'): RollEntry => ({
	id: 'roll', at: 0, label: 'Test', kind,
	result: { rolls: [die], modifier: 0, total: die }
});

describe('roll sound decision', () => {
	it('uses the first d10 for skill and stat crits and fumbles', () => {
		expect(soundForRoll(entry(10))).toBe('crit');
		expect(soundForRoll(entry(1, 'stat'))).toBe('fumble');
		expect(soundForRoll(entry(5))).toBeNull();
		expect(soundForRoll(entry(10, 'damage'))).toBeNull();
		expect(soundForRoll(entry(1, 'free'))).toBeNull();
	});
});

describe('device setting', () => {
	it('defaults off and persists the chosen value', () => {
		const values = new Map<string, string>();
		const storage = {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => { values.set(key, value); }
		};
		expect(readSoundEnabled(storage)).toBe(false);
		expect(writeSoundEnabled(true, storage)).toBe(true);
		expect(values.get(SOUND_KEY)).toBe('1');
		expect(readSoundEnabled(storage)).toBe(true);
		expect(writeSoundEnabled(false, storage)).toBe(true);
		expect(readSoundEnabled(storage)).toBe(false);
	});

	it('fails closed when storage is blocked', () => {
		const blocked = {
			getItem: (_key: string): string | null => { throw new Error('blocked'); },
			setItem: (_key: string, _value: string): void => { throw new Error('blocked'); }
		};
		expect(readSoundEnabled(blocked)).toBe(false);
		expect(writeSoundEnabled(true, blocked)).toBe(false);
	});
});
