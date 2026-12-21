/**
 * Import of devices from a yahka instance (the `native` part of `system.adapter.yahka.<n>`).
 *
 * yahka maps states to HomeKit services and characteristics; this module turns them into HomeKnob devices and
 * properties. What HomeKnob has no use for (constant values, "in use" flags, colours) is left out and
 * listed in the report.
 */
import type { Convert, DeviceConfig, PropConfig } from './mapping';

/** Result of an import. */
export interface YahkaImport {
	devices: DeviceConfig[];
	props: PropConfig[];
	/** One line per skipped device or characteristic, and a summary. */
	report: string[];
}

/** Options of an import. */
export interface YahkaImportOptions {
	/** First number for device ids (`d<n>`). */
	firstId: number;
	/** Room name of a state (from ioBroker's room enums), or an empty string. */
	roomOf?: (stateId: string) => string;
	/** Names of devices that exist already; those are skipped. */
	existing?: Set<string>;
}

/** HomeKit service → HomeKnob type and characteristic → property key. */
const SERVICES: Record<string, { type: string; chars: Record<string, string> }> = {
	Outlet: { type: 'switch', chars: { On: 'on' } },
	Switch: { type: 'switch', chars: { On: 'on' } },
	Fan: { type: 'switch', chars: { On: 'on' } },
	Lightbulb: { type: 'light', chars: { On: 'on', Brightness: 'brightness' } },
	WindowCovering: {
		type: 'blind',
		chars: {
			TargetPosition: 'position',
			CurrentPosition: 'position',
			PositionState: 'moving',
			HoldPosition: 'stop',
		},
	},
	Thermostat: {
		type: 'thermostat',
		chars: { TargetTemperature: 'setpoint', CurrentTemperature: 'actual', CurrentRelativeHumidity: 'humidity' },
	},
	TemperatureSensor: {
		type: 'sensor',
		chars: { CurrentTemperature: 'temperature', StatusLowBattery: 'battery_low' },
	},
	HumiditySensor: {
		type: 'sensor',
		chars: { CurrentRelativeHumidity: 'humidity', StatusLowBattery: 'battery_low' },
	},
	ContactSensor: { type: 'sensor', chars: { ContactSensorState: 'contact', StatusLowBattery: 'battery_low' } },
	MotionSensor: { type: 'sensor', chars: { MotionDetected: 'motion', StatusLowBattery: 'battery_low' } },
	AirQualitySensor: {
		type: 'sensor',
		chars: {
			AirQuality: 'air_quality',
			CarbonDioxideLevel: 'co2',
			VOCDensity: 'voc',
			StatusLowBattery: 'battery_low',
		},
	},
};

/** Homematic DIRECTION (0 none, 1 up, 2 down) as knob value. */
const HM_DIRECTION = '0=stop;1=up;2=down';

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
	return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function str(x: unknown): string {
	return typeof x === 'string' ? x : '';
}

/** Where a characteristic gets its value from, in HomeKnob terms. */
interface Source {
	state: string;
	stateWrite?: string;
	ackOnly?: boolean;
	convert?: Convert;
	param?: string;
}

/**
 * Reads yahka's in/out function.
 *
 * @param c - Characteristic
 */
function source(c: Obj): Source | string {
	const fn = str(c.inOutFunction);
	const p = c.inOutParameters;
	switch (fn) {
		case 'ioBroker.State':
		case 'ioBroker.State.Defered':
		case 'ioBroker.State.OnlyACK':
			if (!str(p)) {
				return 'no state';
			}
			return { state: str(p), ackOnly: fn === 'ioBroker.State.OnlyACK' };
		case 'ioBroker.MultiState':
			if (isObj(p) && str(p.readState)) {
				return { state: str(p.readState), stateWrite: str(p.writeState) || undefined };
			}
			return 'no state';
		case 'ioBroker.homematic.Dimmer.On':
			if (isObj(p) && str(p.levelState)) {
				const def = typeof p.defaultSwitchOnLevel === 'number' ? p.defaultSwitchOnLevel : 100;
				return { state: str(p.levelState), convert: 'level', param: String(def) };
			}
			return 'no level state';
		case 'ioBroker.homematic.Dimmer.Brightness':
			if (isObj(p) && str(p.levelState)) {
				return { state: str(p.levelState) };
			}
			return 'no level state';
		case 'ioBroker.homematic.WindowCovering.TargetPosition':
			if (Array.isArray(p) && str(p[0])) {
				return { state: str(p[0]) };
			}
			return 'no level state';
		case 'const':
			return 'constant value';
		default:
			return `function ${fn || '(none)'} not supported`;
	}
}

/**
 * Reads yahka's conversion function and adds it to the source.
 *
 * @param c - Characteristic
 * @param key - HomeKnob property key
 * @param src - Source so far
 */
function conversion(c: Obj, key: string, src: Source): Source | string {
	const fn = str(c.conversionFunction);
	const p = c.conversionParameters;
	switch (fn) {
		case '':
		case 'passthrough':
			return src;
		case 'HomematicDirectionToHomekitPositionState':
			return { ...src, convert: 'map', param: HM_DIRECTION };
		case 'level255':
			return { ...src, convert: 'scale', param: '0..255' };
		case 'scaleInt':
		case 'scaleFloat': {
			const lo = isObj(p) ? p['iobroker.min'] : undefined;
			const hi = isObj(p) ? p['iobroker.max'] : undefined;
			if (typeof lo === 'number' && typeof hi === 'number') {
				return { ...src, convert: 'scale', param: `${lo}..${hi}` };
			}
			return 'scale without range';
		}
		case 'invert':
		case 'inverse':
			if (key === 'on' || key === 'contact' || key === 'motion' || key === 'battery_low') {
				return { ...src, convert: 'not' };
			}
			return { ...src, convert: 'invert', param: typeof p === 'number' ? String(p) : undefined };
		default:
			return `conversion ${fn} not supported`;
	}
}

/**
 * Converts the settings of a yahka instance into HomeKnob devices.
 *
 * @param native - `native` of the yahka instance object
 * @param opts - Options
 */
export function importYahka(native: unknown, opts: YahkaImportOptions): YahkaImport {
	const out: YahkaImport = { devices: [], props: [], report: [] };
	const bridge = isObj(native) && isObj(native.bridge) ? native.bridge : undefined;
	const list = bridge && Array.isArray(bridge.devices) ? bridge.devices : [];
	if (!bridge) {
		out.report.push('no yahka bridge found');
		return out;
	}
	let next = opts.firstId;
	let skippedDevices = 0;
	for (const yd of list) {
		if (!isObj(yd)) {
			continue;
		}
		const devName = str(yd.name) || 'Device';
		if (yd.enabled === false) {
			out.report.push(`${devName}: disabled in yahka, skipped`);
			skippedDevices++;
			continue;
		}
		const services = Array.isArray(yd.services) ? yd.services.filter(isObj) : [];
		for (const ys of services) {
			const svcType = str(ys.type);
			const name = services.length > 1 && str(ys.name) ? str(ys.name) : devName;
			const map = SERVICES[svcType];
			if (!map) {
				out.report.push(`${name}: service ${svcType} not supported, skipped`);
				skippedDevices++;
				continue;
			}
			if (opts.existing?.has(name)) {
				out.report.push(`${name}: exists already, skipped`);
				skippedDevices++;
				continue;
			}
			const id = `d${next}`;
			const props = new Map<string, PropConfig>();
			const chars = Array.isArray(ys.characteristics) ? ys.characteristics.filter(isObj) : [];
			for (const c of chars) {
				const cname = str(c.name);
				if (c.enabled === false) {
					continue;
				}
				const key = map.chars[cname];
				if (!key) {
					out.report.push(`${name}: ${cname} not used`);
					continue;
				}
				let src = source(c);
				if (typeof src !== 'string') {
					src = conversion(c, key, src);
				}
				if (typeof src === 'string') {
					out.report.push(`${name}: ${cname} skipped (${src})`);
					continue;
				}
				const prop: PropConfig = { device: id, key, ...src };
				const pr = isObj(c.properties) ? c.properties : {};
				if (typeof pr.minValue === 'number') {
					prop.min = pr.minValue;
				}
				if (typeof pr.maxValue === 'number') {
					prop.max = pr.maxValue;
				}
				if (typeof pr.minStep === 'number' && pr.minStep > 0) {
					prop.step = pr.minStep;
				}
				const had = props.get(key);
				if (!had) {
					props.set(key, prop);
				} else if (cname.startsWith('Current')) {
					/* read the actual value, write to the target */
					props.set(key, { ...had, state: prop.state, stateWrite: had.state, ackOnly: prop.ackOnly });
				} else if (cname.startsWith('Target')) {
					props.set(key, { ...had, stateWrite: prop.state });
				}
			}
			if (props.size === 0) {
				out.report.push(`${name}: nothing usable, skipped`);
				skippedDevices++;
				continue;
			}
			const first = [...props.values()][0];
			out.devices.push({
				id,
				enabled: true,
				name,
				room: opts.roomOf?.(first.state) ?? '',
				type: map.type,
				favorite: false,
			});
			for (const p of props.values()) {
				if (p.stateWrite === p.state) {
					delete p.stateWrite;
				}
				out.props.push(p);
			}
			next++;
		}
	}
	out.report.unshift(
		`${out.devices.length} devices with ${out.props.length} properties taken over, ${skippedDevices} skipped`,
	);
	return out;
}

/**
 * Finds the room of a state: the state itself, its channel or its device may be member of a room enum.
 *
 * @param members - Object id → room (enum id or name), from `enum.rooms.*`
 * @param stateId - State id
 */
export function roomFromEnums(members: Map<string, string>, stateId: string): string {
	const parts = stateId.split('.');
	for (let n = parts.length; n > 2; n--) {
		const hit = members.get(parts.slice(0, n).join('.'));
		if (hit) {
			return hit;
		}
	}
	return '';
}
