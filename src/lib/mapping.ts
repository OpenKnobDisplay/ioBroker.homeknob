/**
 * Mapping of ioBroker states to HomeKnob devices.
 *
 * The configuration (rooms, devices, properties) comes from the instance settings. `Mapper` turns it into the
 * layout sent to the knobs, converts state values to normalised knob values and back, and remembers the
 * current values. It does not talk to ioBroker itself, so it can be tested on its own.
 */
import { createHash } from 'node:crypto';
import {
	type Device,
	type DeviceType,
	type LayoutMsg,
	type PropertySpec,
	type ResError,
	type Value,
	ADAPTER_KEYS,
	DEVICE_TYPES,
	valueFits,
} from './protocol';
import { converter } from './units';

/** A room as configured. Ids look like `r3` and are given by the adapter. */
export interface RoomConfig {
	id: string;
	name: string;
	icon?: string;
}

/** A device as configured; `room` is the room name (empty = no room). Ids look like `d17`. */
export interface DeviceConfig {
	id: string;
	enabled: boolean;
	name: string;
	room: string;
	type: string;
	favorite: boolean;
}

/**
 * How a state value is converted:
 * - `none`: as it is
 * - `invert`: number, knob = max − state (param: max, default 100)
 * - `scale`: number, state range `a..b` (param) ↔ 0–100 on the knob
 * - `map`: value table `state=knob;…` (param), for example `0=stop;1=up;2=down`
 * - `level`: `on` derived from a level state (> 0); switching on restores the last level (param: default level)
 * - `not`: boolean inverted
 */
export type Convert = 'none' | 'invert' | 'scale' | 'map' | 'level' | 'not';
export const CONVERTS: readonly Convert[] = ['none', 'invert', 'scale', 'map', 'level', 'not'];

/** One property of a device and the states behind it. */
export interface PropConfig {
	device: string;
	key: string;
	/** State that is read (and written, unless `stateWrite` is set). */
	state: string;
	/** Separate state for commands, for example a target value. */
	stateWrite?: string;
	/** Show only confirmed values (ack = true). */
	ackOnly?: boolean;
	convert?: Convert;
	param?: string;
	min?: number | null;
	max?: number | null;
	step?: number | null;
	/** Unit on the knob */
	unit?: string;
	/** Unit of the state; empty = the one of the ioBroker object */
	unitIn?: string;
	/** Travel time in seconds (position, brightness). */
	travel?: number | null;
}

/** The mapping part of the instance settings. */
export interface MappingConfig {
	rooms: RoomConfig[];
	devices: DeviceConfig[];
	props: PropConfig[];
}

type Kind = 'bool' | 'number' | 'text' | 'momentary';

/** Kind, writability and default description of each property key. */
const KEYS: Record<string, { kind: Kind; w: boolean; spec?: PropertySpec }> = {
	on: { kind: 'bool', w: true },
	brightness: { kind: 'number', w: true, spec: { min: 0, max: 100, step: 1, unit: '%' } },
	ct: { kind: 'number', w: true, spec: { min: 2000, max: 6500, step: 100, unit: 'K' } },
	position: { kind: 'number', w: true, spec: { min: 0, max: 100, step: 1, unit: '%' } },
	stop: { kind: 'momentary', w: true },
	tilt: { kind: 'number', w: true, spec: { min: 0, max: 100, step: 1, unit: '%' } },
	moving: { kind: 'text', w: false, spec: { values: ['up', 'down', 'stop'] } },
	working: { kind: 'bool', w: false },
	setpoint: { kind: 'number', w: true, spec: { min: 5, max: 30, step: 0.5, unit: '°C' } },
	actual: { kind: 'number', w: false, spec: { unit: '°C' } },
	mode: { kind: 'text', w: true },
	humidity: { kind: 'number', w: false, spec: { unit: '%' } },
	trigger: { kind: 'momentary', w: true },
	temperature: { kind: 'number', w: false, spec: { unit: '°C' } },
	contact: { kind: 'bool', w: false },
	motion: { kind: 'bool', w: false },
	co2: { kind: 'number', w: false, spec: { unit: 'ppm' } },
	voc: { kind: 'number', w: false },
	air_quality: { kind: 'number', w: false, spec: { min: 1, max: 5 } },
	battery_low: { kind: 'bool', w: false },
	pv: { kind: 'number', w: false, spec: { unit: 'W' } },
	load: { kind: 'number', w: false, spec: { unit: 'W' } },
	grid: { kind: 'number', w: false, spec: { unit: 'W' } },
	battery_power: { kind: 'number', w: false, spec: { unit: 'W' } },
	battery: { kind: 'number', w: false, spec: { min: 0, max: 100, unit: '%' } },
	energy_total: { kind: 'number', w: false, spec: { unit: 'kWh' } },
	gas_total: { kind: 'number', w: false, spec: { unit: 'm³' } },
	water_total: { kind: 'number', w: false, spec: { unit: 'l' } },
};

/** The knob formats these itself (W, from 1000 W kW) or expects this unit: the display unit is fixed. */
const FIXED_UNIT = new Set(['pv', 'load', 'grid', 'battery_power', 'energy_total']);

const DEVICE_ID_RE = /^d[1-9]\d*$/;
const ROOM_ID_RE = /^r[1-9]\d*$/;

/**
 * Gives every room and device a stable id and adds rooms that devices name but the room list lacks.
 * Returns the completed configuration and whether anything changed (then it has to be saved).
 *
 * @param cfg - Mapping from the settings
 */
export function assignIds(cfg: MappingConfig): { cfg: MappingConfig; changed: boolean } {
	let changed = false;
	const fix = <T extends { id: string }>(list: T[], re: RegExp, prefix: string): T[] => {
		let next = 1 + Math.max(0, ...list.filter(x => re.test(x.id)).map(x => Number(x.id.slice(1))));
		const seen = new Set<string>();
		return list.map(x => {
			if (re.test(x.id) && !seen.has(x.id)) {
				seen.add(x.id);
				return x;
			}
			changed = true;
			const id = `${prefix}${next++}`;
			seen.add(id);
			return { ...x, id };
		});
	};
	const rooms = fix(
		(cfg.rooms ?? []).map(r => ({ ...r, name: r.name.trim() })),
		ROOM_ID_RE,
		'r',
	);
	const devices = fix(cfg.devices ?? [], DEVICE_ID_RE, 'd');
	const known = new Set(rooms.map(r => r.name));
	for (const d of devices) {
		const name = (d.room ?? '').trim();
		if (name && !known.has(name)) {
			known.add(name);
			rooms.push({ id: '', name });
		}
	}
	return { cfg: { rooms: fix(rooms, ROOM_ID_RE, 'r'), devices, props: cfg.props ?? [] }, changed };
}

/** A configured property, ready for use. */
interface Prop {
	dev: string;
	key: string;
	kind: Kind;
	spec: PropertySpec;
	read?: string;
	write?: string;
	ackOnly: boolean;
	convert: Convert;
	range: [number, number];
	table: Array<[string, string]>;
	/** Number parameter: default level (`level`) or maximum (`invert`), default 100. */
	paramNum: number;
	/** Unit of the state from the settings; empty = the one of the ioBroker object */
	unitIn: string;
	/** Converts from the unit of the state to the one on the knob */
	toUnit?: (x: number) => number;
}

/** A state write that a knob command results in. */
export interface StateWrite {
	id: string;
	val: Value;
}

/** Result of a command: states to write, or an error code for the knob. */
export type CommandResult = { ok: true; writes: StateWrite[] } | { ok: false; err: ResError };

function num(x: unknown): number | null {
	if (typeof x === 'number') {
		return Number.isFinite(x) ? x : null;
	}
	if (typeof x === 'boolean') {
		return x ? 1 : 0;
	}
	if (typeof x === 'string' && x.trim() !== '') {
		const n = Number(x.replace(',', '.'));
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function bool(x: unknown): boolean | null {
	if (typeof x === 'boolean') {
		return x;
	}
	if (typeof x === 'number') {
		return x !== 0;
	}
	if (typeof x === 'string') {
		const s = x.trim().toLowerCase();
		if (['true', 'on', '1', 'open', 'yes'].includes(s)) {
			return true;
		}
		if (['false', 'off', '0', 'closed', 'no', ''].includes(s)) {
			return false;
		}
	}
	return null;
}

function text(x: unknown): string {
	return typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean' ? String(x) : JSON.stringify(x);
}

function round(x: number, digits = 2): number {
	const f = 10 ** digits;
	return Math.round(x * f) / f;
}

/**
 * Parses `a..b` (also `a-b` for positive numbers) into a range.
 *
 * @param param - Parameter text
 */
export function parseRange(param: string | undefined): [number, number] | undefined {
	const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(?:\.\.|-|–)\s*(-?\d+(?:[.,]\d+)?)\s*$/.exec(param ?? '');
	if (!m) {
		return undefined;
	}
	const a = Number(m[1].replace(',', '.'));
	const b = Number(m[2].replace(',', '.'));
	return a === b ? undefined : [a, b];
}

/**
 * Parses a value table `state=knob;state=knob`.
 *
 * @param param - Parameter text
 */
export function parseTable(param: string | undefined): Array<[string, string]> {
	return (param ?? '')
		.split(/[;\n]/)
		.map(p => p.split('='))
		.filter(p => p.length === 2 && p[0].trim() !== '' && p[1].trim() !== '')
		.map(p => [p[0].trim(), p[1].trim()]);
}

/**
 * Converts a value for the state it is written to, by the state's type.
 *
 * @param type - `common.type` of the target state
 * @param val - Value to write
 */
export function coerceToType(type: string | undefined, val: Value): ioBroker.StateValue {
	switch (type) {
		case 'boolean':
			return bool(val) ?? false;
		case 'number':
			return num(val) ?? 0;
		case 'string':
			return val === null ? '' : String(val);
		default:
			return val;
	}
}

/** Layout, conversions and current values of one mapping. */
/**
 * How the state of a property is used: values read from it, commands written to it.
 *
 * @param key - Property key, for example `brightness`
 */
export function keyAccess(key: string): { read: boolean; write: boolean } {
	const def = KEYS[key];
	return { read: !!def && def.kind !== 'momentary', write: !!def?.w };
}

export class Mapper {
	public readonly layout: LayoutMsg;
	/** Problems found in the configuration, for the log. */
	public readonly warnings: string[] = [];
	private readonly props = new Map<string, Prop>();
	private readonly byState = new Map<string, Prop[]>();
	private readonly vals = new Map<string, Record<string, Value>>();
	private readonly lastLevel = new Map<string, number>();
	/** Blinds with a `working` state: motor runs, direction from the state and target of the last command. */
	private readonly working = new Map<string, boolean | undefined>();
	private readonly direction = new Map<string, string>();
	private readonly target = new Map<string, number>();

	public constructor(cfg: MappingConfig) {
		const roomId = new Map(cfg.rooms.map(r => [r.name, r.id]));
		const devices: Device[] = [];
		const enabled = new Map<string, DeviceConfig>();
		for (const d of cfg.devices) {
			if (!d.enabled) {
				continue;
			}
			if (!(d.type in DEVICE_TYPES)) {
				this.warnings.push(`device ${d.id} (${d.name}): unknown type ${d.type}`);
				continue;
			}
			enabled.set(d.id, d);
		}
		const specs = new Map<string, Record<string, PropertySpec>>();
		for (const pc of cfg.props) {
			const dev = enabled.get(pc.device);
			if (!dev) {
				if (!cfg.devices.some(d => d.id === pc.device)) {
					this.warnings.push(`property ${pc.key}: no device ${pc.device}`);
				}
				continue;
			}
			const allowed = [
				...(DEVICE_TYPES[dev.type as DeviceType] as readonly string[]),
				...(ADAPTER_KEYS[dev.type as DeviceType] ?? []),
			];
			const def = KEYS[pc.key];
			if (!def || !allowed.includes(pc.key)) {
				this.warnings.push(`device ${dev.id} (${dev.name}): ${dev.type} has no property ${pc.key}`);
				continue;
			}
			if (this.props.has(`${dev.id}.${pc.key}`)) {
				this.warnings.push(`device ${dev.id} (${dev.name}): property ${pc.key} mapped twice`);
				continue;
			}
			const state = (pc.state ?? '').trim();
			const stateWrite = (pc.stateWrite ?? '').trim();
			const convert: Convert = CONVERTS.includes(pc.convert as Convert) ? (pc.convert as Convert) : 'none';
			const p: Prop = {
				dev: dev.id,
				key: pc.key,
				kind: def.kind,
				spec: { ...def.spec },
				read: def.kind === 'momentary' ? undefined : state || undefined,
				write: def.w ? stateWrite || state || undefined : undefined,
				ackOnly: pc.ackOnly === true,
				convert,
				range: parseRange(pc.param) ?? [0, 100],
				table: parseTable(pc.param),
				paramNum: num(pc.param) ?? 100,
				unitIn: (pc.unitIn ?? '').trim(),
			};
			if (!p.read && !p.write) {
				this.warnings.push(`device ${dev.id} (${dev.name}): property ${pc.key} has no state`);
				continue;
			}
			if (convert === 'scale' && !parseRange(pc.param)) {
				this.warnings.push(`device ${dev.id} (${dev.name}): ${pc.key} needs a range like 0..255`);
			}
			if (convert === 'map' && p.table.length === 0) {
				this.warnings.push(`device ${dev.id} (${dev.name}): ${pc.key} needs a table like 0=stop;1=up`);
			}
			if (typeof pc.min === 'number') {
				p.spec.min = pc.min;
			}
			if (typeof pc.max === 'number') {
				p.spec.max = pc.max;
			}
			if (typeof pc.step === 'number' && pc.step > 0) {
				p.spec.step = pc.step;
			}
			if (pc.unit && !FIXED_UNIT.has(pc.key)) {
				p.spec.unit = pc.unit;
			}
			if ((pc.key === 'position' || pc.key === 'brightness') && typeof pc.travel === 'number' && pc.travel >= 0) {
				p.spec.travel = pc.travel;
			}
			if (p.kind === 'text' && convert === 'map' && !p.spec.values) {
				p.spec.values = [...new Set(p.table.map(t => t[1]))];
			}
			if (p.write) {
				p.spec.w = true;
			}
			this.props.set(`${dev.id}.${pc.key}`, p);
			if (p.read) {
				const list = this.byState.get(p.read) ?? [];
				list.push(p);
				this.byState.set(p.read, list);
			}
			const s = specs.get(dev.id) ?? {};
			if (pc.key === 'working') {
				/* not a knob property: the knob sees it as `moving` */
				this.working.set(dev.id, undefined);
				s.moving ??= { ...KEYS.moving.spec };
			} else {
				s[pc.key] = p.spec;
			}
			specs.set(dev.id, s);
		}
		const usedRooms = new Set<string>();
		for (const d of enabled.values()) {
			const props = specs.get(d.id);
			if (!props) {
				this.warnings.push(`device ${d.id} (${d.name}): no properties, not shown`);
				continue;
			}
			const room = d.room ? (roomId.get(d.room.trim()) ?? null) : null;
			if (room) {
				usedRooms.add(room);
			}
			devices.push({ id: d.id, room, type: d.type as DeviceType, name: d.name, props });
		}
		const shown = new Set(devices.map(d => d.id));
		const body = {
			rooms: cfg.rooms
				.filter(r => usedRooms.has(r.id))
				.map(r => (r.icon ? { id: r.id, name: r.name, icon: r.icon } : { id: r.id, name: r.name })),
			favorites: cfg.devices.filter(d => d.favorite && shown.has(d.id)).map(d => d.id),
			devices,
		};
		const rev = createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 8);
		this.layout = { t: 'layout', rev, ...body };
	}

	/** All states whose values are shown. */
	public readStates(): string[] {
		return [...this.byState.keys()];
	}

	/**
	 * Tells the mapper the unit of a state (from its object). Measured values are converted to the unit on the
	 * knob; a unit in the settings has priority. Call it before the first value and before the layout is sent.
	 * Returns warnings for units that do not fit.
	 *
	 * @param id - State id
	 * @param objectUnit - `common.unit` of the state, may be missing
	 */
	public setStateUnit(id: string, objectUnit: string | undefined): string[] {
		const out: string[] = [];
		for (const p of this.byState.get(id) ?? []) {
			const from = p.unitIn || (objectUnit ?? '').trim();
			if (p.kind !== 'number' || p.write || p.convert !== 'none' || !from || !p.spec.unit) {
				continue;
			}
			const conv = converter(from, p.spec.unit);
			if (conv === undefined) {
				const what = `${p.dev}: ${p.key} is measured in ${from}, which cannot be converted to ${p.spec.unit}`;
				if (FIXED_UNIT.has(p.key)) {
					out.push(`${what}; choose another state`);
				} else {
					out.push(`${what}; the knob shows ${from}`);
					p.spec.unit = from;
				}
			} else if (conv !== 'same') {
				p.toUnit = conv;
			}
		}
		return out;
	}

	/** All states that commands are written to. */
	public writeStates(): string[] {
		return [...new Set([...this.props.values()].map(p => p.write).filter((x): x is string => !!x))];
	}

	/**
	 * Takes a new state value; returns the knob values that changed (empty if none).
	 *
	 * @param id - State id
	 * @param val - New value
	 * @param ack - Whether the value is confirmed
	 */
	public stateChanged(id: string, val: unknown, ack: boolean): Record<string, Record<string, Value>> {
		const out: Record<string, Record<string, Value>> = {};
		const list = this.byState.get(id);
		if (!list) {
			return out;
		}
		const n = num(val);
		if (n !== null && n > 0) {
			this.lastLevel.set(id, n);
		}
		for (const p of list) {
			if (p.ackOnly && !ack) {
				continue;
			}
			let v = this.fromState(p, val);
			if (v === undefined) {
				continue;
			}
			let key = p.key;
			if (this.working.has(p.dev) && (key === 'working' || key === 'moving')) {
				if (key === 'working') {
					this.working.set(p.dev, v === true);
				} else {
					this.direction.set(p.dev, String(v));
				}
				key = 'moving';
				v = this.movingOf(p.dev);
				if (v === undefined) {
					continue;
				}
			}
			const cur = this.vals.get(p.dev) ?? {};
			if (cur[key] === v) {
				continue;
			}
			cur[key] = v;
			this.vals.set(p.dev, cur);
			(out[p.dev] ??= {})[key] = v;
		}
		return out;
	}

	/**
	 * Current values of the given devices.
	 *
	 * @param devices - Device ids
	 */
	public values(devices: string[]): Record<string, Record<string, Value>> {
		const out: Record<string, Record<string, Value>> = {};
		for (const d of devices) {
			const v = this.vals.get(d);
			if (v) {
				out[d] = { ...v };
			}
		}
		return out;
	}

	/**
	 * Turns a knob command into state writes.
	 *
	 * @param dev - Device id
	 * @param key - Property key
	 * @param val - Value sent by the knob
	 */
	public command(dev: string, key: string, val: Value): CommandResult {
		const p = this.props.get(`${dev}.${key}`);
		if (!p) {
			return { ok: false, err: 'unknown' };
		}
		if (!p.write) {
			return { ok: false, err: 'readonly' };
		}
		if (p.kind === 'momentary') {
			return { ok: true, writes: [{ id: p.write, val: true }] };
		}
		if (p.kind === 'bool' && typeof val !== 'boolean') {
			return { ok: false, err: 'range' };
		}
		if (p.kind === 'number' && typeof val !== 'number') {
			return { ok: false, err: 'range' };
		}
		if (p.kind === 'text' && typeof val !== 'string') {
			return { ok: false, err: 'range' };
		}
		if (!valueFits(p.spec, val)) {
			return { ok: false, err: 'range' };
		}
		const out = this.toState(p, val);
		if (out !== undefined && key === 'position' && typeof val === 'number') {
			this.target.set(dev, val);
		}
		return out === undefined ? { ok: false, err: 'range' } : { ok: true, writes: [{ id: p.write, val: out }] };
	}

	/**
	 * `moving` of a blind with a `working` state: stop while the motor is off; while it runs the direction
	 * state, else the direction towards the last commanded position.
	 *
	 * @param dev - Device id
	 */
	private movingOf(dev: string): Value | undefined {
		const w = this.working.get(dev);
		if (w === undefined) {
			return this.direction.get(dev);
		}
		if (!w) {
			return 'stop';
		}
		const dir = this.direction.get(dev);
		if (dir === 'up' || dir === 'down') {
			return dir;
		}
		const target = this.target.get(dev);
		const pos = this.vals.get(dev)?.position;
		if (target === undefined || typeof pos !== 'number' || target === pos) {
			return undefined;
		}
		return target > pos ? 'up' : 'down';
	}

	private fromState(p: Prop, val: unknown): Value | undefined {
		if (val === null || val === undefined) {
			return null;
		}
		switch (p.convert) {
			case 'level': {
				const n = num(val);
				return n === null ? undefined : n > 0;
			}
			case 'not': {
				const b = bool(val);
				return b === null ? undefined : !b;
			}
			case 'map': {
				const hit = p.table.find(t => t[0] === text(val) || (num(t[0]) !== null && num(t[0]) === num(val)));
				if (!hit) {
					return undefined;
				}
				return this.asKind(p, hit[1]);
			}
			case 'invert': {
				const n = num(val);
				return n === null ? undefined : round(p.paramNum - n);
			}
			case 'scale': {
				const n = num(val);
				const [a, b] = p.range;
				return n === null ? undefined : round(((n - a) / (b - a)) * 100);
			}
			default:
				return this.asKind(p, val);
		}
	}

	private toState(p: Prop, val: Value): Value | undefined {
		switch (p.convert) {
			case 'level': {
				if (val === false) {
					return 0;
				}
				const last = p.read ? this.lastLevel.get(p.read) : undefined;
				return last ?? p.paramNum;
			}
			case 'not':
				return !val;
			case 'map': {
				const hit = p.table.find(t => t[1] === String(val));
				if (!hit) {
					return undefined;
				}
				return num(hit[0]) ?? bool(hit[0]) ?? hit[0];
			}
			case 'invert':
				return round(p.paramNum - (val as number));
			case 'scale': {
				const [a, b] = p.range;
				return round(a + ((val as number) / 100) * (b - a), 3);
			}
			default:
				return val;
		}
	}

	private asKind(p: Prop, val: unknown): Value | undefined {
		switch (p.kind) {
			case 'bool':
				return bool(val) ?? undefined;
			case 'number': {
				const n = num(val);
				return n === null ? undefined : round(p.toUnit ? p.toUnit(n) : n);
			}
			case 'text':
				return text(val);
			default:
				return undefined;
		}
	}
}
