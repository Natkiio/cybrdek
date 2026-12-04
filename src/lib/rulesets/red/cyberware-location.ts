import { cyberwareDef, type InstalledCyberware } from './cyberware.ts';

export type BodyRegion = 'head' | 'eyes' | 'ears' | 'face' | 'neck' | 'torso' | 'arms' | 'hands' | 'legs' | 'feet';

export interface CyberwareLocation {
	regions: BodyRegion[];
	label: string;
}

const located: Partial<Record<string, BodyRegion>> = {
	'techhair': 'head',
	'shift-tacts': 'eyes',
	'cybereye': 'eyes',
	'cyberaudio-suite': 'ears',
	'audiovox': 'neck',
	'cybersnake': 'face',
	'gills': 'neck',
	'nasal-filters': 'face',
	'vampyres': 'face',
	'cyberarm': 'arms',
	'standard-hand': 'hands',
	'big-knucks': 'hands',
	'grapple-hand': 'hands',
	'rippers': 'hands',
	'scratchers': 'hands',
	'slice-n-dice': 'hands',
	'subdermal-grip': 'hands',
	'tool-hand': 'hands',
	'wolvers': 'hands',
	'cyberleg': 'legs',
	'standard-foot': 'feet',
	'grip-foot': 'feet',
	'skate-foot': 'feet',
	'talon-foot': 'feet',
	'web-foot': 'feet',
	'artificial-shoulder-mount': 'arms',
	'multioptic-mount': 'eyes',
	'sensor-array': 'ears'
};

const labels: Record<BodyRegion, string> = {
	head: 'Head', eyes: 'Eyes', ears: 'Ears', face: 'Face', neck: 'Neck',
	torso: 'Torso', arms: 'Arm (side not recorded)', hands: 'Hand (side not recorded)',
	legs: 'Leg (side not recorded)', feet: 'Foot (side not recorded)'
};

/** Saved cyberware has a host, but no left/right placement. Never infer a side. */
export function cyberwareLocation(piece: InstalledCyberware, installed: readonly InstalledCyberware[]): CyberwareLocation {
	const def = cyberwareDef(piece.defId);
	if (!def) return { regions: [], label: 'Location unknown' };

	let region = located[def.id];
	if (!region && piece.hostId) {
		const host = installed.find((item) => item.id === piece.hostId);
		const hostDef = host && cyberwareDef(host.defId);
		if (hostDef?.id === 'cyberarm') region = 'arms';
		else if (hostDef?.id === 'cyberleg') region = 'legs';
		else if (hostDef?.id === 'cybereye') region = 'eyes';
		else if (hostDef?.id === 'cyberaudio-suite') region = 'ears';
	}
	if (!region) {
		if (def.category === 'cyberoptics') region = 'eyes';
		else if (def.category === 'cyberaudio') region = 'ears';
		else if (def.category === 'cyberlimbs') {
			if (def.hosts?.length === 1) region = def.hosts[0] === 'cyberarm' ? 'arms' : 'legs';
			else return { regions: [], label: 'Arm or leg; installation site not recorded' };
		}
	}
	if (region) return { regions: [region], label: labels[region] };
	if (def.category === 'neuralware') return { regions: [], label: 'Nervous system; no specific site recorded' };
	if (def.id === 'chemskin' || def.id === 'skin-weave' || def.id === 'subdermal-armor') {
		return { regions: [], label: 'Skin across the body' };
	}
	if (def.id === 'grafted-muscle-and-bone-lace' || def.id.startsWith('implanted-linear-frame')) {
		return { regions: [], label: 'Muscles and skeleton across the body' };
	}
	return { regions: [], label: 'Installation site not recorded' };
}
