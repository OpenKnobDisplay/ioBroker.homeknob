/**
 * Suggests a HomeKnob device for an ioBroker object (device, channel or state): type, name and which state
 * belongs to which property. Uses the roles of the states first, then well-known state names (for example
 * `LEVEL`, `STATE`, `SET_POINT_TEMPERATURE`). The user can correct everything afterwards.
 */
import type { PropConfig } from './mapping';
import type { DeviceType } from './protocol';

/** What the detection needs to know about a state. */
export interface StateInfo {
	id: string;
	role?: string;
	type?: string;
	write?: boolean;
	min?: number;
	max?: number;
}

/** A suggested device. */
export interface Suggestion {
	type: DeviceType;
	props: Array<Omit<PropConfig, 'device'>>;
}

const ROLES: Array<[RegExp, string]> = [
	[/^switch\.light$/, 'on'],
	[/^level\.(dimmer|brightness)$/, 'brightness'],
	[/^level\.color\.temperature$/, 'ct'],
	[/^level\.(blind|curtain|shutter)$/, 'position'],
	[/^button\.stop/, 'stop'],
	[/^level\.tilt$/, 'tilt'],
	[/^indicator\.working$/, 'working'],
	[/^level\.temperature$/, 'setpoint'],
	[/^value\.temperature$/, 'temperature'],
	[/^value\.humidity$/, 'humidity'],
	[/^sensor\.(window|door|contact)/, 'contact'],
	[/^sensor\.motion$/, 'motion'],
	[/^value\.co2$/, 'co2'],
	[/^indicator\.(maintenance\.)?lowbat$/, 'battery_low'],
	[/^value\.battery$/, 'battery'],
	[/^value\.power\.produced$/, 'pv'],
	[/^value\.power(\.consumption)?$/, 'load'],
	[/^switch(\.power)?$/, 'on'],
	[/^button(\.press)?$/, 'trigger'],
];

const NAMES: Array<[RegExp, string]> = [
	[/^(SET_POINT_TEMPERATURE|SET_TEMPERATURE|SETPOINT|SETPOINT_TEMPERATURE)$/, 'setpoint'],
	[/^(ACTUAL_TEMPERATURE)$/, 'actual'],
	[/^(TEMPERATURE)$/, 'temperature'],
	[/^(HUMIDITY|ACTUAL_HUMIDITY)$/, 'humidity'],
	[/^(LEVEL_2|SLATS_LEVEL|TILT)$/, 'tilt'],
	[/^(STOP)$/, 'stop'],
	[/^(WORKING|ACTIVITY_STATE_WORKING)$/, 'working'],
	[/^(DIRECTION)$/, 'moving'],
	[/^(MOTION|PRESENCE_DETECTION_STATE)$/, 'motion'],
	[/^(LOW_BAT|LOWBAT)$/, 'battery_low'],
	[/^(CO2|CARBON_DIOXIDE)$/, 'co2'],
	[/^(BRIGHTNESS|BRI|DIMMER)$/, 'brightness'],
	[/^(COLOR_TEMPERATURE|CT)$/, 'ct'],
	[/^(LEVEL)$/, 'level'],
	[/^(STATE|ON|POWER)$/, 'state'],
];

const BLIND_WORDS = /(rollladen|rolladen|rollo|jalousie|shutter|blind|markise|awning|curtain|vorhang)/i;

/**
 * Suggests a device for the states below an object.
 *
 * @param name - Name of the object the user picked
 * @param rootRole - Its role (for example `light`, `blind`), may be empty
 * @param states - The states below it (or only the state itself)
 */
export function suggestDevice(name: string, rootRole: string, states: StateInfo[]): Suggestion | undefined {
	const blindHint = BLIND_WORDS.test(name) || /blind|shutter/.test(rootRole);
	const found = new Map<string, StateInfo>();
	const put = (key: string, st: StateInfo): void => {
		if (!found.has(key)) {
			found.set(key, st);
		}
	};
	/* roles first, they are the most reliable */
	for (const st of states) {
		const hit = ROLES.find(([re]) => re.test(st.role ?? ''));
		if (hit) {
			put(hit[1], st);
		}
	}
	/* then well-known state names */
	for (const st of states) {
		const last = (st.id.split('.').pop() ?? '').toUpperCase();
		const hit = NAMES.find(([re]) => re.test(last));
		if (!hit) {
			continue;
		}
		let key = hit[1];
		if (key === 'level') {
			key = blindHint || found.has('stop') || found.has('tilt') ? 'position' : 'brightness';
		} else if (key === 'state') {
			key = st.type === 'boolean' && st.write === false ? 'contact' : 'on';
		}
		put(key, st);
	}
	/* a thermostat reads its room temperature as `actual` */
	if (found.has('setpoint') && found.has('temperature') && !found.has('actual')) {
		found.set('actual', found.get('temperature')!);
		found.delete('temperature');
	}

	let type: DeviceType;
	if (found.has('position')) {
		type = 'blind';
	} else if (found.has('setpoint')) {
		type = 'thermostat';
	} else if (
		found.has('brightness') ||
		found.has('ct') ||
		(found.has('on') && /light|licht|lamp|leuchte/i.test(`${name} ${rootRole}`))
	) {
		type = 'light';
	} else if (found.has('on')) {
		type = 'switch';
	} else if (found.has('trigger')) {
		type = 'scene';
	} else if (found.has('pv') || found.has('load')) {
		type = 'energy';
	} else if (['temperature', 'humidity', 'contact', 'motion', 'co2', 'battery_low'].some(k => found.has(k))) {
		type = 'sensor';
	} else {
		return undefined;
	}

	const allowed: Record<DeviceType, string[]> = {
		light: ['on', 'brightness', 'ct'],
		switch: ['on'],
		blind: ['position', 'stop', 'tilt', 'moving', 'working'],
		thermostat: ['setpoint', 'actual', 'humidity'],
		scene: ['trigger'],
		sensor: ['temperature', 'humidity', 'contact', 'motion', 'co2', 'battery_low'],
		energy: ['pv', 'load', 'grid', 'battery_power', 'battery'],
	};
	const props: Suggestion['props'] = [];
	for (const key of allowed[type]) {
		const st = found.get(key);
		if (!st) {
			continue;
		}
		const p: Omit<PropConfig, 'device'> = { key, state: st.id };
		/* percentages that the device counts differently */
		if (['brightness', 'position', 'tilt'].includes(key) && st.max !== undefined && st.max !== 100) {
			const min = st.min ?? 0;
			p.convert = 'scale';
			p.param = `${min}..${st.max}`;
		}
		/* Homematic DIRECTION: 0 none, 1 up, 2 down */
		if (key === 'moving' && st.type === 'number') {
			p.convert = 'map';
			p.param = '0=stop;1=up;2=down';
		}
		props.push(p);
	}
	/* a dimmer without its own switch: on/off from the level */
	if (type === 'light' && !found.has('on') && found.has('brightness')) {
		const b = props.find(p => p.key === 'brightness')!;
		props.unshift({ key: 'on', state: b.state, convert: 'level' });
	}
	return { type, props };
}
