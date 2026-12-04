import { describe, expect, it } from 'vitest';
import { cyberwareLocation } from './cyberware-location.ts';
import type { InstalledCyberware } from './cyberware.ts';

const piece = (id: string, defId: string, hostId?: string): InstalledCyberware => ({ id, defId, hostId, hl: 0 });

describe('cyberwareLocation', () => {
	it('uses the installed host for options that fit either limb', () => {
		const arm = piece('arm', 'cyberarm');
		const leg = piece('leg', 'cyberleg');
		expect(cyberwareLocation(piece('cover', 'plastic-covering', arm.id), [arm, leg]).regions).toEqual(['arms']);
		expect(cyberwareLocation(piece('cover', 'plastic-covering', leg.id), [arm, leg]).regions).toEqual(['legs']);
	});

	it('does not place a body system or unspecified implant on an arbitrary region', () => {
		expect(cyberwareLocation(piece('link', 'neural-link'), []).regions).toEqual([]);
		expect(cyberwareLocation(piece('skin', 'skin-weave'), []).label).toBe('Skin across the body');
		expect(cyberwareLocation(piece('cover', 'plastic-covering'), []).regions).toEqual([]);
	});
});
