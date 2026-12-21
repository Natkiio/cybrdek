import { describe, expect, it } from 'vitest';
import { MODULE_SECTIONS, moduleContentHash, validateModuleManifest, type ModuleManifest } from './manifest.js';

// Original sample data only; no published rules content is bundled here.
async function sample(): Promise<ModuleManifest> {
	const content: Omit<ModuleManifest, 'contentHash'> = {
		schemaVersion: 1,
		id: 'skyport-test',
		version: '1.2.0',
		name: 'Skyport Test Rules',
		author: 'Cybrdek contributors',
		provenance: { kind: 'original', notice: 'Original fictional example for schema tests.' },
		sections: {
			roles: [{ id: 'courier', name: 'Courier', fields: { specialty: { kind: 'reference', section: 'skills', id: 'navigation' } } }],
			skills: [{ id: 'navigation', name: 'Navigation', fields: { stat: { kind: 'text', value: 'Perception' } } }],
			weapons: [{ id: 'flare-launcher', name: 'Flare Launcher', fields: { damage: { kind: 'text', value: '1d6' } } }],
			armor: [], cyberware: [], gear: [], programs: []
		}
	};
	return { ...content, contentHash: await moduleContentHash(content) };
}

describe('device-only module manifest v1', () => {
	it('accepts original data and pins its canonical SHA-256 content', async () => {
		const manifest = await sample();
		expect(await validateModuleManifest(manifest)).toEqual({ ok: true, manifest });
		const reordered = { contentHash: manifest.contentHash, sections: manifest.sections, author: manifest.author,
			name: manifest.name, version: manifest.version, id: manifest.id, schemaVersion: manifest.schemaVersion,
			provenance: manifest.provenance };
		expect((await validateModuleManifest(reordered)).ok).toBe(true);
	});

	it('rejects a changed record with the old hash', async () => {
		const manifest = await sample();
		manifest.sections.skills[0].name = 'Changed';
		expect(await validateModuleManifest(manifest)).toEqual({ ok: false,
			issues: [{ path: '$.contentHash', message: 'Content hash does not match' }] });
	});

	it('checks every required section, unique stable IDs and local references', async () => {
		const manifest = await sample();
		delete (manifest.sections as Partial<typeof manifest.sections>).programs;
		manifest.sections.skills.push({ ...manifest.sections.skills[0] });
		manifest.sections.roles[0].fields.specialty = { kind: 'reference', section: 'skills', id: 'missing' };
		const result = await validateModuleManifest(manifest);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining([
			'$.sections.programs', '$.sections.skills[1].id', '$.sections.roles[0].fields.specialty'
		]));
	});

	it('rejects executable-looking fields, URLs, markup, unknown keys and unsupported schemas', async () => {
		const manifest = await sample();
		(manifest as unknown as Record<string, unknown>).script = 'run()';
		manifest.schemaVersion = 2 as 1;
		manifest.sections.gear.push({ id: 'signal', name: 'Signal', fields: {
			link: { kind: 'text', value: 'https://example.test' },
			formula: { kind: 'text', value: '${attack + 1}' }
		} });
		const result = await validateModuleManifest(manifest);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining([
			'$.script', '$.schemaVersion', '$.sections.gear[0].fields.link.value', '$.sections.gear[0].fields.formula.value'
		]));
	});

	it('keeps the typed data surface finite and disallows unknown value kinds', async () => {
		const manifest = await sample();
		manifest.sections.weapons[0].fields.damage = { kind: 'number', value: Number.POSITIVE_INFINITY };
		manifest.sections.weapons[0].fields.payload = { kind: 'script', value: 'run()' } as never;
		const result = await validateModuleManifest(manifest);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining([
			'$.sections.weapons[0].fields.damage.value', '$.sections.weapons[0].fields.payload.kind'
		]));
	});

	it('declares all seven supported collections explicitly', () => {
		expect(MODULE_SECTIONS).toEqual(['roles', 'skills', 'weapons', 'armor', 'cyberware', 'gear', 'programs']);
	});
});
