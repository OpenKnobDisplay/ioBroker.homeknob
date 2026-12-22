/**
 * Instance settings as the admin page edits them, and their conversion to the mapping (`MappingConfig`).
 *
 * The admin page shows one section per device; the states of its properties are fields of the device row
 * (`p_<key>` for the state, `p_<key>_w` for a separate command state and so on), so the user never types a
 * device id. Rooms refer to ioBroker's room enums (`enum.rooms.*`); a device names its enum and gets the
 * HomeKnob room that belongs to it. Older settings (a separate property table, rooms by name) are still read.
 */
import { type Convert, type DeviceConfig, type MappingConfig, type PropConfig, CONVERTS } from './mapping';
import { ADAPTER_KEYS, DEVICE_TYPES, type DeviceType } from './protocol';

/** A room row: ioBroker room enum, optional own name, icon. Ids look like `r3` and are given by the adapter. */
export interface RoomRow {
	id: string;
	/** `enum.rooms.…`; empty for a room that exists only in HomeKnob */
	enum: string;
	/** Name on the knob; empty = name of the enum */
	name: string;
	icon: string;
}

/** A device row: device fields and the fields of its properties (`p_<key>…`). */
export interface DeviceRow {
	id: string;
	enabled: boolean;
	name: string;
	type: string;
	/** `enum.rooms.…`, or a room name (older settings) */
	room: string;
	favorite: boolean;
	[field: string]: unknown;
}

/** The parts of the native settings this module handles. */
export interface Settings {
	rooms: RoomRow[];
	devices: DeviceRow[];
	/** Older settings: properties as a separate table */
	props?: PropConfig[];
}

/** Field suffixes of a property in a device row. */
export const PROP_FIELDS = {
	state: '',
	stateWrite: '_w',
	convert: '_conv',
	param: '_param',
	ackOnly: '_ack',
	min: '_min',
	max: '_max',
	step: '_step',
	unit: '_unit',
	unitIn: '_unitIn',
	travel: '_travel',
} as const;

/**
 * Name of the field of a property in a device row.
 *
 * @param key - Property key, for example `brightness`
 * @param what - Which part of the property
 */
export function propField(key: string, what: keyof typeof PROP_FIELDS): string {
	return `p_${key}${PROP_FIELDS[what]}`;
}

function str(x: unknown): string {
	return typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : '';
}

function optNum(x: unknown): number | null {
	if (x === '' || x === null || x === undefined) {
		return null;
	}
	const n = typeof x === 'number' ? x : Number(str(x).replace(',', '.'));
	return Number.isFinite(n) ? n : null;
}

/**
 * Property keys a device type offers (protocol section 5); unknown types offer none.
 *
 * @param type - Device type
 */
export function keysOf(type: string): readonly string[] {
	const own = (DEVICE_TYPES as Record<string, readonly string[]>)[type] ?? [];
	return [...own, ...(ADAPTER_KEYS[type as DeviceType] ?? [])];
}

/**
 * Properties of a device row: every key of its type that has a state.
 *
 * @param row - Device row
 */
export function propsOfRow(row: DeviceRow): PropConfig[] {
	const out: PropConfig[] = [];
	for (const key of keysOf(row.type)) {
		const state = str(row[propField(key, 'state')]);
		if (!state) {
			continue;
		}
		const p: PropConfig = { device: row.id, key, state };
		const w = str(row[propField(key, 'stateWrite')]);
		if (w && w !== state) {
			p.stateWrite = w;
		}
		const conv = str(row[propField(key, 'convert')]) as Convert;
		if (conv && conv !== 'none' && CONVERTS.includes(conv)) {
			p.convert = conv;
		}
		const param = str(row[propField(key, 'param')]);
		if (param) {
			p.param = param;
		}
		if (row[propField(key, 'ackOnly')] === true) {
			p.ackOnly = true;
		}
		for (const k of ['min', 'max', 'step', 'travel'] as const) {
			const n = optNum(row[propField(key, k)]);
			if (n !== null) {
				p[k] = n;
			}
		}
		const unit = str(row[propField(key, 'unit')]);
		if (unit) {
			p.unit = unit;
		}
		const unitIn = str(row[propField(key, 'unitIn')]);
		if (unitIn) {
			p.unitIn = unitIn;
		}
		out.push(p);
	}
	return out;
}

/**
 * Device row from a device and its properties (yahka import, older settings).
 *
 * @param dev - Device
 * @param props - Its properties
 */
export function rowFromDevice(dev: DeviceConfig, props: PropConfig[]): DeviceRow {
	const row: DeviceRow = {
		id: dev.id,
		enabled: dev.enabled !== false,
		name: dev.name,
		type: dev.type,
		room: dev.room ?? '',
		favorite: dev.favorite === true,
	};
	for (const p of props) {
		row[propField(p.key, 'state')] = p.state;
		if (p.stateWrite) {
			row[propField(p.key, 'stateWrite')] = p.stateWrite;
		}
		if (p.convert && p.convert !== 'none') {
			row[propField(p.key, 'convert')] = p.convert;
		}
		if (p.param) {
			row[propField(p.key, 'param')] = p.param;
		}
		if (p.ackOnly) {
			row[propField(p.key, 'ackOnly')] = true;
		}
		for (const k of ['min', 'max', 'step', 'travel'] as const) {
			if (typeof p[k] === 'number') {
				row[propField(p.key, k)] = p[k];
			}
		}
		if (p.unit) {
			row[propField(p.key, 'unit')] = p.unit;
		}
		if (p.unitIn) {
			row[propField(p.key, 'unitIn')] = p.unitIn;
		}
	}
	return row;
}

/**
 * Name of a room on the knob: its own name, else the name of its enum.
 *
 * @param room - Room row
 * @param enumNames - Enum id → name (in the system language)
 */
export function roomName(room: RoomRow, enumNames: Map<string, string>): string {
	return str(room.name) || enumNames.get(room.enum) || room.enum.split('.').pop() || '';
}

/**
 * Finds the room a script means: its id (r1), its name on the knob or its ioBroker room (enum id or name).
 * Case is ignored. Returns the room id or '' if no room matches.
 */
export function findRoom(rooms: RoomRow[], enumNames: Map<string, string>, what: string): string {
	const w = what.trim().toLowerCase();
	if (!w) {
		return '';
	}
	const hit = rooms.find(
		r =>
			r.id.toLowerCase() === w ||
			roomName(r, enumNames).toLowerCase() === w ||
			r.enum.toLowerCase() === w ||
			(enumNames.get(r.enum) ?? '').toLowerCase() === w,
	);
	return hit ? hit.id : '';
}

const nextId = (ids: string[], prefix: string): (() => string) => {
	const re = new RegExp(`^${prefix}([1-9]\\d*)$`);
	let n = 1 + Math.max(0, ...ids.map(i => Number(re.exec(i)?.[1] ?? 0)));
	return () => `${prefix}${n++}`;
};

/**
 * Completes the settings: ids for new rooms and devices, a room row for every room enum a device uses,
 * properties of older settings moved into their device rows. `changed` says whether they must be saved.
 *
 * @param s - Settings
 * @param enumNames - Enum id → name
 */
export function fixSettings(s: Settings, enumNames: Map<string, string>): { settings: Settings; changed: boolean } {
	let changed = false;
	const rooms: RoomRow[] = (s.rooms ?? []).map(r => ({
		id: str(r.id),
		enum: str(r.enum),
		name: str(r.name),
		icon: str(r.icon),
	}));
	const devices: DeviceRow[] = (s.devices ?? []).map(d => ({ ...d }));

	/* older settings: separate property table */
	if (Array.isArray(s.props) && s.props.length > 0) {
		for (const d of devices) {
			const mine = s.props.filter(p => p.device === d.id);
			if (mine.length) {
				Object.assign(d, pick(rowFromDevice(d, mine)));
			}
		}
		changed = true;
	}

	/* rooms used by devices */
	for (const d of devices) {
		const r = str(d.room);
		if (r.startsWith('enum.') && !rooms.some(x => x.enum === r)) {
			rooms.push({ id: '', enum: r, name: '', icon: guessIcon(enumNames.get(r) ?? r) });
			changed = true;
		} else if (r && !r.startsWith('enum.') && !rooms.some(x => roomName(x, enumNames) === r)) {
			rooms.push({ id: '', enum: '', name: r, icon: guessIcon(r) });
			changed = true;
		}
	}

	const seen = new Set<string>();
	const roomId = nextId(
		rooms.map(r => r.id),
		'r',
	);
	for (const r of rooms) {
		if (!/^r[1-9]\d*$/.test(r.id) || seen.has(r.id)) {
			r.id = roomId();
			changed = true;
		}
		seen.add(r.id);
	}
	const devId = nextId(
		devices.map(d => str(d.id)),
		'd',
	);
	for (const d of devices) {
		if (!/^d[1-9]\d*$/.test(str(d.id)) || seen.has(d.id)) {
			d.id = devId();
			changed = true;
		}
		seen.add(d.id);
	}
	const out: Settings = { rooms, devices };
	if (Array.isArray(s.props)) {
		out.props = [];
	}
	return { settings: out, changed };
}

/** Only the property fields of a row. */
function pick(row: DeviceRow): Record<string, unknown> {
	return Object.fromEntries(Object.entries(row).filter(([k]) => k.startsWith('p_')));
}

/**
 * The mapping the adapter works with.
 *
 * @param s - Completed settings (`fixSettings`)
 * @param enumNames - Enum id → name
 */
export function toMapping(s: Settings, enumNames: Map<string, string>): MappingConfig {
	const rooms = s.rooms.map(r => ({ id: r.id, name: roomName(r, enumNames), icon: r.icon || undefined }));
	const devices: DeviceConfig[] = [];
	const props: PropConfig[] = [];
	for (const d of s.devices) {
		const r = str(d.room);
		let room = '';
		if (r.startsWith('enum.')) {
			const row = s.rooms.find(x => x.enum === r);
			room = row ? roomName(row, enumNames) : (enumNames.get(r) ?? '');
		} else {
			room = r;
		}
		devices.push({
			id: d.id,
			enabled: d.enabled !== false,
			name: str(d.name) || d.id,
			room,
			type: str(d.type),
			favorite: d.favorite === true,
		});
		props.push(...propsOfRow(d));
	}
	return { rooms, devices, props };
}

/** Room icons offered in the admin page (the knob draws its own symbol for each). */
export const ROOM_ICONS = [
	'sofa',
	'kitchen',
	'dining',
	'bed',
	'kids',
	'bath',
	'office',
	'hallway',
	'stairs',
	'basement',
	'attic',
	'laundry',
	'garage',
	'garden',
	'terrace',
	'guest',
	'gym',
	'workshop',
	'house',
] as const;

/**
 * Icon for a room name (German and English words); `house` if nothing fits.
 *
 * @param name - Room name
 */
export function guessIcon(name: string): string {
	const n = name.toLowerCase();
	const rules: Array<[RegExp, string]> = [
		[/wohn|living|lounge|sofa/, 'sofa'],
		[/küche|kueche|kitchen/, 'kitchen'],
		[/ess|dining/, 'dining'],
		[/kind|kids|child|baby/, 'kids'],
		[/schlaf|bed/, 'bed'],
		[/bad|bath|wc|toilet|dusch/, 'bath'],
		[/büro|buero|office|arbeit|study/, 'office'],
		[/flur|diele|hall|entr|eingang/, 'hallway'],
		[/treppe|stair/, 'stairs'],
		[/keller|basement|cellar/, 'basement'],
		[/dach|attic|speicher/, 'attic'],
		[/wasch|laundry|hauswirt/, 'laundry'],
		[/garage|carport/, 'garage'],
		[/garten|garden|außen|aussen|outdoor/, 'garden'],
		[/terrasse|balkon|terrace|balcony/, 'terrace'],
		[/gast|guest/, 'guest'],
		[/fitness|gym|sport/, 'gym'],
		[/werkstatt|workshop|hobby/, 'workshop'],
	];
	return rules.find(([re]) => re.test(n))?.[1] ?? 'house';
}
