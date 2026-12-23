import assert from 'node:assert/strict';
import { Mapper } from './mapping';
import { formatMeter, formatNumber, preview, type Preview } from './preview';
import { toMapping } from './settings';

/** Preview of a device row with the given state values; units are those of the ioBroker objects */
function show(
	row: Record<string, unknown>,
	states: Record<string, unknown>,
	units: Record<string, string> = {},
): Preview {
	const dev = { id: 'd1', enabled: true, name: 'Test', room: '', favorite: false, type: 'light', ...row };
	const mapper = new Mapper(toMapping({ rooms: [], devices: [dev] }, new Map()));
	for (const id of mapper.readStates()) {
		mapper.setStateUnit(id, units[id]);
	}
	for (const [id, val] of Object.entries(states)) {
		mapper.stateChanged(id, val, true);
	}
	return preview(mapper.layout.devices[0], mapper.values(['d1']).d1 ?? {}, true);
}

describe('preview', () => {
	it('formats numbers like the knob', () => {
		assert.equal(formatNumber(21.5, 1), '21,5');
		assert.equal(formatNumber(21.02, 1), '21');
		assert.equal(formatNumber(-0.3, 0), '0');
		assert.equal(formatMeter(12.34), '12,3');
		assert.equal(formatMeter(1234.5), '1235');
		assert.equal(formatMeter(1234567), '1 234 567');
	});
	it('light: scaled brightness, empty ring when off', () => {
		const row = { p_on: 'a.on', p_brightness: 'a.level', p_brightness_conv: 'scale', p_brightness_param: '0..255' };
		const on = show(row, { 'a.on': true, 'a.level': 127.5 });
		assert.deepEqual([on.value, on.unit, on.sub, on.ring, on.active], ['50', '%', 'An', 0.5, true]);
		const off = show(row, { 'a.on': false, 'a.level': 127.5 });
		assert.deepEqual([off.value, off.sub, off.ring, off.active], ['50', 'Aus', 0, false]);
	});
	it('shows a dash without a value', () => {
		const p = show({ type: 'switch', p_on: 'a.on' }, {});
		assert.deepEqual([p.value, p.unit, p.ring], ['–', '', 0]);
	});
	it('blind: end positions and movement in words', () => {
		const row = { type: 'blind', p_position: 'a.pos', p_moving: 'a.dir' };
		assert.equal(show(row, { 'a.pos': 0 }).sub, 'Geschlossen');
		assert.equal(show(row, { 'a.pos': 100 }).sub, 'Offen');
		assert.equal(show(row, { 'a.pos': 40 }).sub, '');
		assert.equal(show(row, { 'a.pos': 40, 'a.dir': 'up' }).sub, 'Fährt auf');
	});
	it('thermostat: setpoint in the middle, actual value as pointer', () => {
		const p = show(
			{ type: 'thermostat', p_setpoint: 'a.set', p_actual: 'a.act', p_humidity: 'a.hum' },
			{ 'a.set': 21, 'a.act': 17.5, 'a.hum': 48.6 },
		);
		assert.deepEqual([p.value, p.unit, p.sub], ['21,0', '°C', 'Ist 17,5 °C · 48 %']);
		assert.equal(p.pointer, 0.5);
		assert.equal(p.active, true);
	});
	it('sensor and energy: main value and further ones', () => {
		const s = show(
			{ type: 'sensor', p_humidity: 'a.h', p_contact: 'a.c', p_battery_low: 'a.b' },
			{ 'a.h': 50, 'a.c': true, 'a.b': false },
		);
		assert.deepEqual([s.value, s.ring, s.extra], ['Offen', null, ['Feuchte 50 %']]);
		const e = show(
			{ type: 'energy', p_pv: 'a.pv', p_load: 'a.load' },
			{ 'a.pv': 3.21, 'a.load': 640 },
			{ 'a.pv': 'kW', 'a.load': 'W' },
		);
		assert.deepEqual([e.value, e.unit, e.extra], ['3,2', 'kW', ['Verbrauch 640 W']]);
	});
	it('meters and scenes have no ring', () => {
		const w = show({ type: 'water', p_water_total: 'a.w' }, { 'a.w': 12.345 }, { 'a.w': 'm³' });
		assert.deepEqual([w.value, w.unit, w.sub, w.ring], ['12 345', 'l', 'Zählerstand', null]);
		const s = show({ type: 'scene', p_trigger: 'a.s' }, {});
		assert.deepEqual([s.value, s.sub, s.ring], ['', 'Szene', null]);
	});
});
