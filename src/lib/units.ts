/**
 * Units of measured values: converts what a state delivers into the unit the knob shows.
 */

/** Unit → quantity and factor to its base unit (W, Wh, l). */
const UNITS: Record<string, [quantity: string, factor: number]> = {
	mw: ['power', 1e-3], // milliwatt; megawatt is handled in find()
	w: ['power', 1],
	kw: ['power', 1e3],
	wh: ['energy', 1],
	kwh: ['energy', 1e3],
	mwh: ['energy', 1e6],
	l: ['volume', 1],
	hl: ['volume', 100],
	'm³': ['volume', 1e3],
	'°c': ['temperature', 1],
	'°f': ['temperature', 1],
};

/** Other spellings found in ioBroker objects */
const ALIAS: Record<string, string> = {
	liter: 'l',
	litre: 'l',
	liters: 'l',
	litres: 'l',
	ltr: 'l',
	m3: 'm³',
	'm^3': 'm³',
	cbm: 'm³',
	qm3: 'm³',
	'kw/h': 'kwh',
	'kw*h': 'kwh',
	'k.w.h': 'kwh',
	watt: 'w',
	c: '°c',
	'° c': '°c',
	f: '°f',
	'° f': '°f',
};

function find(unit: string): { key: string; quantity: string; factor: number } | undefined {
	const raw = unit.trim();
	if (raw === 'MW') {
		return { key: 'MW', quantity: 'power', factor: 1e6 };
	}
	const low = raw.toLowerCase();
	const key = ALIAS[low] ?? low;
	const hit = UNITS[key];
	return hit && { key, quantity: hit[0], factor: hit[1] };
}

/**
 * Quantity of a unit: `power`, `energy`, `volume`, `temperature`, or undefined if it is not known.
 *
 * @param unit - Unit as written in an object or in the settings
 */
export function quantityOf(unit: string): string | undefined {
	return find(unit)?.quantity;
}

/**
 * Conversion from one unit to another: the function for the values, `same` if nothing has to be done (also for
 * unknown units), or undefined if both units are known but measure different things (m³ and kWh).
 *
 * @param from - Unit of the state
 * @param to - Unit on the knob
 */
export function converter(from: string, to: string): ((x: number) => number) | 'same' | undefined {
	const a = find(from);
	const b = find(to);
	if (!a || !b || a.key === b.key) {
		return 'same';
	}
	if (a.quantity !== b.quantity) {
		return undefined;
	}
	if (a.quantity === 'temperature') {
		return a.key === '°f' ? x => ((x - 32) * 5) / 9 : x => (x * 9) / 5 + 32;
	}
	return x => (x * a.factor) / b.factor;
}
