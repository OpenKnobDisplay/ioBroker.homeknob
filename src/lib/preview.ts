/**
 * What the knob shows for one device: the texts and the ring of the device page of the HomeKnob firmware
 * (`scr_device.c`, `hk_app.c`). The admin page draws it as a preview; the values come from the same `Mapper` the
 * adapter uses, so conversions and units are right. Rough on purpose: no glass, no animations.
 */
import type { Device, DeviceType, Value } from './protocol';

/** Colours of the device types, as on the knob */
export const TYPE_COLORS: Record<DeviceType, string> = {
	light: '#FFB347',
	switch: '#4FD1C5',
	blind: '#7AA2FF',
	thermostat: '#FF7043',
	scene: '#B388FF',
	sensor: '#66D19E',
	energy: '#FFD54F',
	gas: '#F48FB1',
	water: '#4FC3F7',
};

/** The knob speaks German and English; `[en, de]` as in its catalogue */
const TEXTS = {
	on: ['On', 'An'],
	off: ['Off', 'Aus'],
	open: ['Open', 'Offen'],
	closed: ['Closed', 'Zu'],
	closedLong: ['Closed', 'Geschlossen'],
	motion: ['Motion', 'Bewegung'],
	still: ['Still', 'Ruhig'],
	opening: ['Opening', 'Fährt auf'],
	closing: ['Closing', 'Fährt zu'],
	scene: ['Scene', 'Szene'],
	actual: ['Now %s °C', 'Ist %s °C'],
	meter: ['Meter reading', 'Zählerstand'],
	load: ['Load', 'Verbrauch'],
	battery: ['Battery', 'Akku'],
	grid: ['Grid', 'Netz'],
	humidity: ['Humidity', 'Feuchte'],
} as const;

const NO_VALUE = '–';
const METERS = ['energy_total', 'gas_total', 'water_total'];
const POWER = ['pv', 'load', 'grid', 'battery_power'];
const SENSOR_ORDER = ['temperature', 'co2', 'contact', 'motion', 'humidity', 'air_quality'];
const ENERGY_ORDER = ['pv', 'load', 'grid', 'battery_power', 'energy_total'];

/** The device page of the knob, ready to draw */
export interface Preview {
	type: DeviceType;
	/** Lit up in the colour of its type */
	active: boolean;
	value: string;
	unit: string;
	/** Second line, may be empty */
	sub: string;
	/** Further values; the knob shows one at a time */
	extra: string[];
	/** Filled part of the ring 0–1; null = no ring */
	ring: number | null;
	/** Pointer at the ring (actual temperature) 0–1; null = none */
	pointer: number | null;
}

/**
 * Number as on the knob: decimal comma, whole numbers without decimals.
 *
 * @param x - Number
 * @param decimals - Decimals of numbers that are not whole
 */
export function formatNumber(x: number, decimals: number): string {
	const whole = decimals <= 0 || Math.abs(x - Math.round(x)) < 0.05;
	return (whole ? String(Math.round(x) || 0) : x.toFixed(decimals)).replace('.', ',');
}

/**
 * Meter reading as on the knob: from 1000 without decimals, from 10000 in groups of three.
 *
 * @param x - Meter reading
 */
export function formatMeter(x: number): string {
	if (Math.abs(x) < 1000) {
		return formatNumber(x, 1);
	}
	const digits = x.toFixed(0);
	return Math.abs(x) < 9999.5 ? digits : digits.replace(/\B(?=(\d{3})+$)/g, ' ');
}

/** The property in the middle of the page; undefined if the device has none that fits */
function mainKey(dev: Device): string | undefined {
	const has = (k: string): boolean => k in dev.props;
	const first = Object.keys(dev.props)[0];
	switch (dev.type) {
		case 'light':
			return has('brightness') ? 'brightness' : 'on';
		case 'switch':
			return 'on';
		case 'blind':
			return 'position';
		case 'thermostat':
			return 'setpoint';
		case 'scene':
			return 'trigger';
		case 'sensor':
			return SENSOR_ORDER.find(has) ?? first;
		case 'energy':
			return ENERGY_ORDER.find(has) ?? 'pv';
		default:
			return first;
	}
}

/** Range of the ring */
function rangeOf(dev: Device, key: string): [number, number] {
	const defaults: Record<string, [number, number]> = {
		setpoint: [5, 30],
		temperature: [0, 40],
		co2: [400, 2000],
		pv: [0, 10000],
		load: [0, 10000],
	};
	const [a, b] = defaults[key] ?? [0, 100];
	const lo = dev.props[key]?.min ?? a;
	const hi = dev.props[key]?.max ?? b;
	return [lo, hi > lo ? hi : lo + 1];
}

/**
 * The page of a device with the given values.
 *
 * @param dev - Device as in the layout for the knobs
 * @param vals - Its values; a missing one is shown as a dash
 * @param german - Language of the knob: German, else English
 */
export function preview(dev: Device, vals: Record<string, Value>, german: boolean): Preview {
	const tr = (k: keyof typeof TEXTS): string => TEXTS[k][german ? 1 : 0];
	const num = (k: string): number | undefined => (typeof vals[k] === 'number' ? vals[k] : undefined);

	const textOf = (key: string): [value: string, unit: string] => {
		const v = vals[key];
		if (v === undefined || v === null) {
			return [NO_VALUE, ''];
		}
		if (typeof v === 'boolean') {
			switch (key) {
				case 'contact':
					return [tr(v ? 'open' : 'closed'), ''];
				case 'motion':
					return [tr(v ? 'motion' : 'still'), ''];
				default:
					return [tr(v ? 'on' : 'off'), ''];
			}
		}
		if (typeof v === 'string') {
			return [v, ''];
		}
		if (METERS.includes(key)) {
			return [formatMeter(v), dev.props[key]?.unit ?? ''];
		}
		if (POWER.includes(key)) {
			return Math.abs(v) >= 1000 ? [oneDecimal(v / 1000), 'kW'] : [formatNumber(v, 0), 'W'];
		}
		if (['setpoint', 'temperature', 'actual'].includes(key)) {
			return [oneDecimal(v), '°C'];
		}
		if (['brightness', 'position', 'humidity', 'battery'].includes(key)) {
			return [formatNumber(v, 0), '%'];
		}
		return [formatNumber(v, 0), key === 'co2' ? 'ppm' : (dev.props[key]?.unit ?? '')];
	};

	const setpoint = num('setpoint');
	const actual = num('actual');
	let active = false;
	let sub = '';
	switch (dev.type) {
		case 'light':
			active = typeof vals.on === 'boolean' ? vals.on : (num('brightness') ?? 0) > 0;
			sub = 'brightness' in dev.props ? tr(active ? 'on' : 'off') : '';
			break;
		case 'switch':
			active = vals.on === true;
			break;
		case 'blind': {
			const pos = num('position');
			active = (pos ?? 0) > 0;
			if (vals.moving === 'up' || vals.moving === 'down') {
				sub = tr(vals.moving === 'up' ? 'opening' : 'closing');
			} else if (pos !== undefined && (pos === 0 || pos >= 100)) {
				sub = tr(pos === 0 ? 'closedLong' : 'open');
			}
			break;
		}
		case 'thermostat': {
			active = (setpoint ?? 0) > (actual ?? 99) + 0.2;
			const humidity = num('humidity');
			if (actual !== undefined) {
				sub = tr('actual').replace('%s', formatNumber(actual, 1));
				if (humidity !== undefined) {
					sub += ` · ${Math.trunc(humidity)} %`;
				}
			}
			break;
		}
		case 'scene':
			sub = tr('scene');
			break;
		case 'sensor':
			active = vals.contact === true || vals.motion === true;
			break;
		case 'energy':
			active = (num('pv' in dev.props ? 'pv' : 'load') ?? 0) > 50;
			break;
		case 'gas':
		case 'water':
			sub = tr('meter');
			break;
	}

	const key = mainKey(dev);
	const [value, unit] = dev.type === 'scene' ? ['', ''] : key ? textOf(key) : [NO_VALUE, ''];

	const extra: string[] = [];
	if (dev.type === 'sensor' || dev.type === 'energy') {
		const names: Record<string, string> = {
			load: tr('load'),
			battery: tr('battery'),
			grid: tr('grid'),
			humidity: tr('humidity'),
		};
		for (const k of Object.keys(dev.props)) {
			if (k !== key && k !== 'battery_low') {
				extra.push([names[k], ...textOf(k)].filter(Boolean).join(' '));
			}
		}
	}

	let ring: number | null = null;
	let pointer: number | null = null;
	if (key && !['trigger', 'contact', 'motion', ...METERS].includes(key)) {
		const [lo, hi] = rangeOf(dev, key);
		const part = (x: number): number => Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
		const v = vals[key];
		ring = typeof v === 'number' ? part(v) : v === true ? 1 : 0;
		if (dev.type === 'light' && !active) {
			ring = 0; /* off: empty ring, the brightness is remembered */
		}
		if (dev.type === 'thermostat' && actual !== undefined) {
			pointer = part(actual);
		}
	}
	return { type: dev.type, active, value, unit, sub, extra, ring, pointer };
}

/** Temperatures and kW always have one decimal */
function oneDecimal(x: number): string {
	const s = formatNumber(x, 1);
	return s.includes(',') ? s : `${s},0`;
}
