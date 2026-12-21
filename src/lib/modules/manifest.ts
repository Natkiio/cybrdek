/** Version 1 is deliberately data-only. No field is interpreted as code. */
export const MODULE_SECTIONS = [
	'roles', 'skills', 'weapons', 'armor', 'cyberware', 'gear', 'programs'
] as const;
export type ModuleSection = (typeof MODULE_SECTIONS)[number];

export type ModuleValue =
	| { kind: 'text'; value: string }
	| { kind: 'number'; value: number }
	| { kind: 'boolean'; value: boolean }
	| { kind: 'reference'; section: ModuleSection; id: string };

export interface ModuleRecord {
	id: string;
	name: string;
	fields: Record<string, ModuleValue>;
}

export interface ModuleManifest {
	schemaVersion: 1;
	id: string;
	version: string;
	name: string;
	author: string;
	provenance: { kind: 'original' | 'licensed'; notice: string };
	contentHash: string;
	sections: Record<ModuleSection, ModuleRecord[]>;
}

export interface ModuleIssue { path: string; message: string }
export type ModuleValidation =
	| { ok: true; manifest: ModuleManifest }
	| { ok: false; issues: ModuleIssue[] };

const idPattern = /^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const hashPattern = /^[a-f0-9]{64}$/;
const fieldPattern = /^[a-z][a-zA-Z0-9]*$/;
const executableField = /(?:script|code|formula|expression|url|endpoint|callback|handler)/i;
const unsafeText = /(?:https?:\/\/|data:|javascript:|<\/?[a-z][^>]*>|\$\{|\b(?:eval|function)\s*\()/i;

function object(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		&& (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
	return JSON.stringify(value);
}

/** Hash covers all manifest content except contentHash itself; object key order is irrelevant. */
export async function moduleContentHash(manifest: Omit<ModuleManifest, 'contentHash'>): Promise<string> {
	const bytes = new TextEncoder().encode(canonical(manifest));
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function validateModuleManifest(input: unknown): Promise<ModuleValidation> {
	const issues: ModuleIssue[] = [];
	let textSize = 0;
	const issue = (path: string, message: string) => issues.push({ path, message });
	const keys = (value: Record<string, unknown>, allowed: readonly string[], path: string) => {
		for (const key of Object.keys(value)) if (!allowed.includes(key)) issue(`${path}.${key}`, 'Unknown field');
	};
	const text = (value: unknown, path: string, max = 160) => {
		if (typeof value !== 'string' || value.trim() !== value || value.length < 1 || value.length > max)
			issue(path, `Expected non-empty text of at most ${max} characters`);
		else {
			textSize += value.length;
			if (unsafeText.test(value)) issue(path, 'URLs, markup and executable expressions are not allowed');
		}
	};
	const id = (value: unknown, path: string) => {
		if (typeof value !== 'string' || value.length > 80 || !idPattern.test(value))
			issue(path, 'Expected a stable lowercase ID');
	};
	if (!object(input)) return { ok: false, issues: [{ path: '$', message: 'Expected a manifest object' }] };
	keys(input, ['schemaVersion', 'id', 'version', 'name', 'author', 'provenance', 'contentHash', 'sections'], '$');
	if (input.schemaVersion !== 1) issue('$.schemaVersion', 'Unsupported schema version');
	id(input.id, '$.id');
	if (typeof input.version !== 'string' || !versionPattern.test(input.version) || input.version.length > 80)
		issue('$.version', 'Expected a semantic version');
	text(input.name, '$.name');
	text(input.author, '$.author');
	if (typeof input.contentHash !== 'string' || !hashPattern.test(input.contentHash))
		issue('$.contentHash', 'Expected a lowercase SHA-256 digest');
	if (!object(input.provenance)) issue('$.provenance', 'Expected provenance');
	else {
		keys(input.provenance, ['kind', 'notice'], '$.provenance');
		if (input.provenance.kind !== 'original' && input.provenance.kind !== 'licensed')
			issue('$.provenance.kind', 'Expected original or licensed');
		text(input.provenance.notice, '$.provenance.notice', 500);
	}
	if (!object(input.sections)) issue('$.sections', 'Expected sections');
	else {
		keys(input.sections, MODULE_SECTIONS, '$.sections');
		const known = new Map<ModuleSection, Set<string>>();
		const references: { path: string; section: ModuleSection; id: string }[] = [];
		for (const section of MODULE_SECTIONS) {
			const path = `$.sections.${section}`;
			const records = input.sections[section];
			if (!Array.isArray(records) || records.length > 1000) { issue(path, 'Expected at most 1000 records'); continue; }
			const ids = new Set<string>();
			known.set(section, ids);
			for (let index = 0; index < records.length; index++) {
				const record = records[index];
				const at = `${path}[${index}]`;
				if (!object(record)) { issue(at, 'Expected a record'); continue; }
				keys(record, ['id', 'name', 'fields'], at);
				id(record.id, `${at}.id`);
				if (typeof record.id === 'string') {
					if (ids.has(record.id)) issue(`${at}.id`, 'Duplicate ID in section');
					ids.add(record.id);
				}
				text(record.name, `${at}.name`);
				if (!object(record.fields) || Object.keys(record.fields).length > 64) { issue(`${at}.fields`, 'Expected at most 64 fields'); continue; }
				for (const [field, value] of Object.entries(record.fields)) {
					const fieldPath = `${at}.fields.${field}`;
					if (!fieldPattern.test(field) || field.length > 60 || executableField.test(field))
						issue(fieldPath, 'Invalid or executable field name');
					if (!object(value)) { issue(fieldPath, 'Expected a typed value'); continue; }
					if (value.kind === 'reference') {
						keys(value, ['kind', 'section', 'id'], fieldPath);
						if (!MODULE_SECTIONS.includes(value.section as ModuleSection)) issue(`${fieldPath}.section`, 'Unknown section');
						id(value.id, `${fieldPath}.id`);
						if (MODULE_SECTIONS.includes(value.section as ModuleSection) && typeof value.id === 'string')
							references.push({ path: fieldPath, section: value.section as ModuleSection, id: value.id });
					} else {
						keys(value, ['kind', 'value'], fieldPath);
						if (value.kind === 'text') text(value.value, `${fieldPath}.value`, 1000);
						else if (value.kind === 'number') {
							if (typeof value.value !== 'number' || !Number.isFinite(value.value) || Math.abs(value.value) > 1e9)
								issue(`${fieldPath}.value`, 'Expected a finite number');
						} else if (value.kind === 'boolean') {
							if (typeof value.value !== 'boolean') issue(`${fieldPath}.value`, 'Expected a boolean');
						} else issue(`${fieldPath}.kind`, 'Unknown value kind');
					}
				}
			}
		}
		for (const ref of references) if (!known.get(ref.section)?.has(ref.id))
			issue(ref.path, `Unresolved ${ref.section} reference`);
	}
	if (textSize > 2_000_000) issue('$', 'Manifest text exceeds 2 million characters');
	if (issues.length) return { ok: false, issues };
	const { contentHash, ...content } = input;
	if (await moduleContentHash(content as unknown as Omit<ModuleManifest, 'contentHash'>) !== contentHash)
		return { ok: false, issues: [{ path: '$.contentHash', message: 'Content hash does not match' }] };
	return { ok: true, manifest: input as unknown as ModuleManifest };
}
