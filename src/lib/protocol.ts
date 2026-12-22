/**
 * HomeKnob protocol, version 1 (see doc/protocol.md).
 *
 * Types of all messages and a strict parser for messages coming from a knob. Nothing in here knows about
 * ioBroker, so it can be unit-tested on its own and reused by other servers later.
 */

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 8099;
export const WS_PATH = '/homeknob';
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const KNOB_ID_RE = /^hk-[0-9a-f]{12}$/;

/** Device types and their property keys (protocol section 5). */
export const DEVICE_TYPES = {
	light: ['on', 'brightness', 'ct'],
	switch: ['on'],
	blind: ['position', 'stop', 'tilt', 'moving'],
	thermostat: ['setpoint', 'actual', 'mode', 'humidity'],
	scene: ['trigger'],
	sensor: ['temperature', 'humidity', 'contact', 'motion', 'co2', 'voc', 'air_quality', 'battery_low'],
	energy: ['load', 'energy_total', 'pv', 'grid', 'battery_power', 'battery'],
	gas: ['gas_total'],
	water: ['water_total'],
} as const;
export type DeviceType = keyof typeof DEVICE_TYPES;

/**
 * Keys that only the adapter knows: they are configured like properties but not sent to the knobs.
 * `working` (blind): true while the motor runs; together with `moving` (direction) or the last command it
 * gives the knob's `moving`.
 */
export const ADAPTER_KEYS: Partial<Record<DeviceType, readonly string[]>> = {
	blind: ['working'],
};

export type Value = boolean | number | string | null;

/** Description of one property in a layout; values are sent separately. */
export interface PropertySpec {
	w?: boolean;
	min?: number;
	max?: number;
	step?: number;
	unit?: string;
	values?: string[];
	/** Seconds from min to max (position, brightness): the knob keeps the target while the device moves. */
	travel?: number;
}

export interface Room {
	id: string;
	name: string;
	icon?: string;
}

export interface Device {
	id: string;
	room: string | null;
	type: DeviceType;
	name: string;
	props: Record<string, PropertySpec>;
}

/** Values per device: device id → property key → value. */
export type Values = Record<string, Record<string, Value>>;

/* ------------------------------------------------------------------ knob → server */

export interface HelloMsg {
	t: 'hello';
	v: number;
	knob: string;
	fw?: string;
	key?: string;
	rev?: string;
	lang?: string;
}
export interface WatchMsg {
	t: 'watch';
	room?: string | null;
	devices?: string[];
	favorites?: boolean;
}
export interface SetMsg {
	t: 'set';
	n: number;
	dev: string;
	key: string;
	val: Value;
}
export interface InfoMsg {
	t: 'info';
	battery?: number;
	charging?: boolean;
	rssi?: number;
	fw?: string;
}
export interface EventMsg {
	t: 'event';
	name: string;
	val?: Value;
}
export interface PingMsg {
	t: 'ping';
}
export interface PongMsg {
	t: 'pong';
}
export type KnobMessage = HelloMsg | WatchMsg | SetMsg | InfoMsg | EventMsg | PingMsg | PongMsg;

/* ------------------------------------------------------------------ server → knob */

export type WelcomeStatus = 'ok' | 'pair' | 'rejected';
export interface WelcomeMsg {
	t: 'welcome';
	v: number;
	server: string;
	/** Name of the server for display, for example `ioBroker · homeknob.0` */
	label?: string;
	status: WelcomeStatus;
	name?: string;
	write?: boolean;
	code?: string;
}
export interface PairedMsg {
	t: 'paired';
	key: string;
	name: string;
	write: boolean;
}
export interface LayoutMsg {
	t: 'layout';
	rev: string;
	rooms: Room[];
	favorites: string[];
	devices: Device[];
	part?: number;
	parts?: number;
}
export interface SnapMsg {
	t: 'snap';
	vals: Values;
}
export interface UpdMsg {
	t: 'upd';
	vals: Values;
	ack?: boolean;
}
export type ResError = 'readonly' | 'unknown' | 'range' | 'failed';
export interface ResMsg {
	t: 'res';
	n: number;
	ok: boolean;
	err?: ResError;
}
export interface ShowMsg {
	t: 'show';
	room?: string;
	dev?: string;
	wake?: boolean;
}
export type ErrCode = 'badmsg' | 'notpaired' | 'version';
export interface ErrMsg {
	t: 'err';
	err: ErrCode;
	msg?: string;
}
export type ServerMessage =
	WelcomeMsg | PairedMsg | LayoutMsg | SnapMsg | UpdMsg | ResMsg | ShowMsg | ErrMsg | PingMsg | PongMsg;

/* ------------------------------------------------------------------ parser */

/** Result of parsing: either a message, an unknown type (to be ignored), or an error. */
export type ParseResult = { ok: true; msg: KnobMessage } | { ok: false; ignore: boolean; error: string };

function isObj(x: unknown): x is Record<string, unknown> {
	return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function optStr(o: Record<string, unknown>, k: string): boolean {
	return o[k] === undefined || typeof o[k] === 'string';
}
function optNum(o: Record<string, unknown>, k: string): boolean {
	return o[k] === undefined || (typeof o[k] === 'number' && Number.isFinite(o[k]));
}
function isValue(x: unknown): x is Value {
	return (
		x === null || typeof x === 'boolean' || typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x))
	);
}
function bad(error: string): ParseResult {
	return { ok: false, ignore: false, error };
}

/**
 * Parses one text frame from a knob. Unknown fields are dropped, unknown message types are reported with
 * `ignore: true` (forward compatible), everything malformed with `ignore: false`.
 *
 * @param raw - Text of the WebSocket frame
 */
export function parseKnobMessage(raw: string): ParseResult {
	if (Buffer.byteLength(raw, 'utf8') > MAX_MESSAGE_BYTES) {
		return bad('message too large');
	}
	let o: unknown;
	try {
		o = JSON.parse(raw);
	} catch {
		return bad('invalid JSON');
	}
	if (!isObj(o) || typeof o.t !== 'string') {
		return bad('missing field t');
	}
	switch (o.t) {
		case 'hello':
			if (typeof o.v !== 'number' || !Number.isInteger(o.v) || o.v < 1) {
				return bad('hello: missing or invalid v');
			}
			if (typeof o.knob !== 'string' || !KNOB_ID_RE.test(o.knob)) {
				return bad('hello: missing or invalid knob id');
			}
			if (!optStr(o, 'fw') || !optStr(o, 'key') || !optStr(o, 'rev') || !optStr(o, 'lang')) {
				return bad('hello: invalid field type');
			}
			return {
				ok: true,
				msg: {
					t: 'hello',
					v: o.v,
					knob: o.knob,
					fw: o.fw as string | undefined,
					key: o.key as string | undefined,
					rev: o.rev as string | undefined,
					lang: o.lang as string | undefined,
				},
			};
		case 'watch': {
			if (o.room !== undefined && o.room !== null && typeof o.room !== 'string') {
				return bad('watch: invalid room');
			}
			if (
				o.devices !== undefined &&
				(!Array.isArray(o.devices) || !o.devices.every(d => typeof d === 'string'))
			) {
				return bad('watch: invalid devices');
			}
			if (o.favorites !== undefined && typeof o.favorites !== 'boolean') {
				return bad('watch: invalid favorites');
			}
			return {
				ok: true,
				msg: {
					t: 'watch',
					room: o.room,
					devices: o.devices,
					favorites: o.favorites,
				},
			};
		}
		case 'set':
			if (typeof o.n !== 'number' || !Number.isInteger(o.n)) {
				return bad('set: missing or invalid n');
			}
			if (typeof o.dev !== 'string' || typeof o.key !== 'string') {
				return bad('set: missing dev or key');
			}
			if (!isValue(o.val)) {
				return bad('set: invalid val');
			}
			return { ok: true, msg: { t: 'set', n: o.n, dev: o.dev, key: o.key, val: o.val } };
		case 'info':
			if (!optNum(o, 'battery') || !optNum(o, 'rssi') || !optStr(o, 'fw')) {
				return bad('info: invalid field type');
			}
			if (o.charging !== undefined && typeof o.charging !== 'boolean') {
				return bad('info: invalid charging');
			}
			return {
				ok: true,
				msg: {
					t: 'info',
					battery: o.battery as number | undefined,
					charging: o.charging,
					rssi: o.rssi as number | undefined,
					fw: o.fw as string | undefined,
				},
			};
		case 'event':
			if (typeof o.name !== 'string' || !o.name) {
				return bad('event: missing name');
			}
			if (o.val !== undefined && !isValue(o.val)) {
				return bad('event: invalid val');
			}
			return { ok: true, msg: { t: 'event', name: o.name, val: o.val } };
		case 'ping':
			return { ok: true, msg: { t: 'ping' } };
		case 'pong':
			return { ok: true, msg: { t: 'pong' } };
		default:
			return { ok: false, ignore: true, error: `unknown message type ${o.t}` };
	}
}

/**
 * Checks a value against a property description before it is passed on (`range` error otherwise).
 *
 * @param spec - Property description from the layout
 * @param val - Value sent by the knob
 */
export function valueFits(spec: PropertySpec, val: Value): boolean {
	if (typeof val === 'number') {
		return (spec.min === undefined || val >= spec.min) && (spec.max === undefined || val <= spec.max);
	}
	if (typeof val === 'string') {
		return !spec.values || spec.values.includes(val);
	}
	return true;
}
