import assert from 'node:assert/strict';
import { suggestDevice } from './detect';
import { Mapper } from './mapping';
import { converter, quantityOf } from './units';

const calc = (from: string, to: string, x: number): number => {
	const c = converter(from, to);
	assert.equal(typeof c, 'function', `${from} -> ${to}`);
	return (c as (x: number) => number)(x);
};

describe('units', () => {
	it('converts within a quantity', () => {
		assert.equal(calc('kW', 'W', 1.5), 1500);
		assert.equal(calc('MW', 'W', 2), 2e6);
		assert.equal(calc('mW', 'W', 500), 0.5);
		assert.equal(calc('Wh', 'kWh', 2500), 2.5);
		assert.equal(calc('m3', 'l', 1.234), 1234);
		assert.equal(calc('Liter', 'm³', 500), 0.5);
		assert.equal(calc('°F', '°C', 212), 100);
	});
	it('leaves equal and unknown units alone, refuses different quantities', () => {
		assert.equal(converter('m3', 'm³'), 'same');
		assert.equal(converter('ppm', 'l'), 'same');
		assert.equal(converter('m³', 'kWh'), undefined);
		assert.equal(quantityOf('kWh'), 'energy');
		assert.equal(quantityOf('ppm'), undefined);
	});
});

describe('meters', () => {
	const mapper = (type: string, key: string, more = {}): Mapper =>
		new Mapper({
			rooms: [{ id: 'r1', name: 'Archiv' }],
			devices: [{ id: 'd1', enabled: true, name: 'Meter', room: 'Archiv', type, favorite: false }],
			props: [{ device: 'd1', key, state: 'x', ...more }],
		});
	const shown = (m: Mapper, val: number): unknown => m.stateChanged('x', val, true).d1;
	const unit = (m: Mapper, key: string): string | undefined => m.layout.devices[0].props[key].unit;

	it('shows water in the chosen unit', () => {
		const l = mapper('water', 'water_total');
		assert.deepEqual(l.setStateUnit('x', 'm³'), []);
		assert.equal(unit(l, 'water_total'), 'l');
		assert.deepEqual(shown(l, 12.345), { water_total: 12345 });
		const m3 = mapper('water', 'water_total', { unit: 'm³' });
		m3.setStateUnit('x', 'l');
		assert.deepEqual(shown(m3, 12345), { water_total: 12.35 });
	});
	it('prefers the unit of the settings', () => {
		const m = mapper('energy', 'load', { unitIn: 'kW' });
		m.setStateUnit('x', 'W');
		assert.deepEqual(shown(m, 1.2), { load: 1200 });
	});
	it('does not convert gas between m³ and kWh', () => {
		const m = mapper('gas', 'gas_total', { unit: 'kWh' });
		assert.equal(m.setStateUnit('x', 'm³').length, 1);
		assert.equal(unit(m, 'gas_total'), 'm³');
		assert.deepEqual(shown(m, 12), { gas_total: 12 });
	});
	it('warns about a meter reading used as power', () => {
		assert.equal(mapper('energy', 'load').setStateUnit('x', 'kWh').length, 1);
	});
	it('suggests meters', () => {
		const one = (name: string, st: object): string | undefined => {
			const s = suggestDevice(name, '', [{ id: 'a.0.b', type: 'number', write: false, ...st }]);
			return s && `${s.type}:${s.props.map(p => p.key).join()}`;
		};
		assert.equal(one('Wasserzähler', { unit: 'm³' }), 'water:water_total');
		assert.equal(one('Gaszähler', { unit: 'm3' }), 'gas:gas_total');
		assert.equal(one('Hauptzähler', { role: 'value.power.consumption', unit: 'kWh' }), 'energy:energy_total');
		assert.equal(one('Hauptzähler', { role: 'value.power', unit: 'W' }), 'energy:load');
		assert.equal(one('Gasse', { unit: 'm³' }), undefined);
	});
});
