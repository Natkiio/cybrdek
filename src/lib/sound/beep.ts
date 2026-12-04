import type { RollEntry } from '#lib/rolls/log.svelte.ts';
import { isCrit, isFumble } from '#lib/rolls/log.svelte.ts';

export type RollSound = 'crit' | 'fumble' | null;
export const SOUND_KEY = 'cybrdek:sound';

export function soundForRoll(entry: RollEntry): RollSound {
	if (isCrit(entry)) return 'crit';
	if (isFumble(entry)) return 'fumble';
	return null;
}

type SoundStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readSoundEnabled(storage?: SoundStorage): boolean {
	try {
		return (storage ?? localStorage).getItem(SOUND_KEY) === '1';
	} catch {
		return false;
	}
}

/** Returns false when browser storage refuses the change. */
export function writeSoundEnabled(enabled: boolean, storage?: SoundStorage): boolean {
	try {
		(storage ?? localStorage).setItem(SOUND_KEY, enabled ? '1' : '0');
		return true;
	} catch {
		return false;
	}
}

let interacted = false;
let audio: AudioContext | undefined;

if (typeof window !== 'undefined') {
	window.addEventListener('pointerdown', () => { interacted = true; }, { once: true, capture: true });
	window.addEventListener('keydown', () => { interacted = true; }, { once: true, capture: true });
}

/** Called only by the local logRoll path, never by campaign subscriptions. */
export function playRollSound(entry: RollEntry): void {
	const sound = soundForRoll(entry);
	if (!sound || !interacted || !readSoundEnabled()) return;
	try {
		audio ??= new AudioContext();
		if (audio.state === 'suspended') void audio.resume().catch(() => {});
		const now = audio.currentTime;
		const oscillator = audio.createOscillator();
		const gain = audio.createGain();
		oscillator.type = sound === 'crit' ? 'triangle' : 'square';
		oscillator.frequency.setValueAtTime(sound === 'crit' ? 660 : 130, now);
		if (sound === 'crit') oscillator.frequency.linearRampToValueAtTime(990, now + 0.13);
		gain.gain.setValueAtTime(0.06, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + (sound === 'crit' ? 0.16 : 0.2));
		oscillator.connect(gain);
		gain.connect(audio.destination);
		oscillator.start(now);
		oscillator.stop(now + (sound === 'crit' ? 0.16 : 0.2));
	} catch {
		// Unsupported or blocked audio must never interrupt a roll.
	}
}
