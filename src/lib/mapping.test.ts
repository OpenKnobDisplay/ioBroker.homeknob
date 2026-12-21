import assert from 'node:assert/strict';
import { type MappingConfig, Mapper, assignIds, coerceToType, parseRange, parseTable } from './mapping';

const CFG: MappingConfig = {
	rooms: [
		{ id: 'r2', name: 'Atelier' },
		{ id: 'r1', name: 'Lounge' },
		{ id: 'r3', name: 'Archiv' },
	],
	devices: [
		{ id: 'd1', enabled: true, name: 'Ceiling', room: 'Lounge', type: 'light', favorite: true },
		{ id: 'd2', enabled: true, name: 'Blind', room: 'Atelier', type: 'blind', favorite: false },
		{ id: 'd3', enabled: true, name: 'Radiator', room: 'Lounge', type: 'thermostat', favorite: false },
		{ id: 'd4', enabled: false, name: 'Old lamp', room: 'Archiv', type: 'light', favorite: true },
		{ id: 'd5', enabled: true, name: 'Good night', room: '', type: 'scene', favorite: true },
		{ id: 'd6', enabled: true, name: 'Window', room: 'Atelier', type: 'sensor', favorite: false },
	],
	props: [
		{ device: 'd1', key: 'on', state: 'hm.dim.LEVEL', convert: 'level', param: '80' },
		{ device: 'd1', key: 'brightness', state: 'hm.dim.LEVEL' },
		{ device: 'd2', key: 'position', state: 'knx.blind.pos', stateWrite: 'knx.blind.set', convert: 'invert' },
		{
			device: 'd2',
			key: 'moving',
			state: 'knx.blind.dir',
			ackOnly: true,
			convert: 'map',
			param: '0=stop;1=up;2=down',
		},
		{ device: 'd2', key: 'stop', state: 'knx.blind.stop' },
		{ device: 'd3', key: 'setpoint', state: 'hm.trv.SET', min: 5, max: 25, step: 0.5 },
		{ device: 'd3', key: 'actual', state: 'hm.trv.ACTUAL' },
		{ device: 'd4', key: 'on', state: 'old.lamp' },
		{ device: 'd5', key: 'trigger', state: 'scene.night' },
		{ device: 'd6', key: 'contact', state: 'zigbee.win.contact', convert: 'not' },
		{ device: 'd6', key: 'temperature', state: 'zigbee.win.raw', convert: 'scale', param: '0..1000' },
	],
};

describe('mapping => layout', () => {
	const m = new Mapper(CFG);

	it('has no warnings for a correct configuration', () => {
		assert.deepEqual(m.warnings, []);
	});

	it('lists used rooms in the configured order and enabled devices only', () => {
		assert.deepEqual(
			m.layout.rooms.map(r => r.id),
			['r2', 'r1'],
		);
		assert.deepEqual(
			m.layout.devices.map(d => d.id),
			['d1', 'd2', 'd3', 'd5', 'd6'],
		);
		assert.deepEqual(m.layout.favorites, ['d1', 'd5']);
		assert.equal(m.layout.devices.find(d => d.id === 'd5')?.room, null);
	});

	it('describes properties with defaults, limits and writability', () => {
		const d3 = m.layout.devices.find(d => d.id === 'd3');
		assert.deepEqual(d3?.props, {
			setpoint: { w: true, min: 5, max: 25, step: 0.5, unit: '°C' },
			actual: { unit: '°C' },
		});
		const d2 = m.layout.devices.find(d => d.id === 'd2');
		assert.deepEqual(d2?.props.moving, { values: ['up', 'down', 'stop'] });
		assert.deepEqual(d2?.props.stop, { w: true });
	});

	it('changes the revision only when the layout changes', () => {
		assert.equal(new Mapper(CFG).layout.rev, m.layout.rev);
		const renamed = { ...CFG, devices: CFG.devices.map(d => (d.id === 'd1' ? { ...d, name: 'Spot' } : d)) };
		assert.notEqual(new Mapper(renamed).layout.rev, m.layout.rev);
	});

	it('watches each read state once and knows the write states', () => {
		assert.deepEqual(m.readStates().sort(), [
			'hm.dim.LEVEL',
			'hm.trv.ACTUAL',
			'hm.trv.SET',
			'knx.blind.dir',
			'knx.blind.pos',
			'zigbee.win.contact',
			'zigbee.win.raw',
		]);
		assert.ok(m.writeStates().includes('knx.blind.set'));
		assert.ok(!m.writeStates().includes('hm.trv.ACTUAL'));
	});

	it('warns about broken entries and leaves them out', () => {
		const w = new Mapper({
			rooms: [],
			devices: [
				{ id: 'd1', enabled: true, name: 'A', room: '', type: 'light', favorite: false },
				{ id: 'd2', enabled: true, name: 'B', room: '', type: 'toaster', favorite: false },
			],
			props: [
				{ device: 'd1', key: 'position', state: 'x' },
				{ device: 'd9', key: 'on', state: 'y' },
				{ device: 'd1', key: 'on', state: '' },
			],
		});
		assert.equal(w.warnings.length, 5);
		assert.deepEqual(w.layout.devices, []);
	});
});

describe('mapping => values', () => {
	it('converts state values for the knob and reports only changes', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.stateChanged('hm.dim.LEVEL', 40, true), { d1: { on: true, brightness: 40 } });
		assert.deepEqual(m.stateChanged('hm.dim.LEVEL', 40, true), {});
		assert.deepEqual(m.stateChanged('hm.dim.LEVEL', 0, true), { d1: { on: false, brightness: 0 } });
		assert.deepEqual(m.stateChanged('knx.blind.pos', 30, true), { d2: { position: 70 } });
		assert.deepEqual(m.stateChanged('zigbee.win.contact', false, true), { d6: { contact: true } });
		assert.deepEqual(m.stateChanged('zigbee.win.raw', 215, true), { d6: { temperature: 21.5 } });
		assert.deepEqual(m.stateChanged('other.state', 1, true), {});
		assert.deepEqual(m.values(['d1', 'd6', 'd9']), {
			d1: { on: false, brightness: 0 },
			d6: { contact: true, temperature: 21.5 },
		});
	});

	it('ignores unconfirmed values where only confirmed ones count', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.stateChanged('knx.blind.dir', 1, false), {});
		assert.deepEqual(m.stateChanged('knx.blind.dir', 1, true), { d2: { moving: 'up' } });
		assert.deepEqual(m.stateChanged('knx.blind.dir', 7, true), {}); /* not in the table */
	});

	it('sends the travel time of positions and dimmers', () => {
		const cfg: MappingConfig = {
			...CFG,
			props: CFG.props.map(p =>
				p.key === 'position' || p.key === 'brightness' ? { ...p, travel: p.key === 'position' ? 25 : 2 } : p,
			),
		};
		const m = new Mapper(cfg);
		assert.equal(m.layout.devices.find(d => d.id === 'd2')?.props.position.travel, 25);
		assert.equal(m.layout.devices.find(d => d.id === 'd1')?.props.brightness.travel, 2);
	});

	it('turns a working state into moving', () => {
		const cfg: MappingConfig = {
			...CFG,
			props: [
				...CFG.props.filter(p => p.key !== 'moving'),
				{ device: 'd2', key: 'working', state: 'knx.blind.run' },
			],
		};
		const m = new Mapper(cfg);
		assert.deepEqual(m.warnings, []);
		const d2 = m.layout.devices.find(d => d.id === 'd2');
		assert.equal(d2?.props.working, undefined); /* adapter only */
		assert.deepEqual(d2?.props.moving, { values: ['up', 'down', 'stop'] });
		m.stateChanged('knx.blind.pos', 80, true); /* inverted: 20 % */
		assert.equal(m.command('d2', 'position', 100).ok, true);
		assert.deepEqual(m.stateChanged('knx.blind.run', true, true), { d2: { moving: 'up' } });
		assert.deepEqual(m.stateChanged('knx.blind.run', false, true), { d2: { moving: 'stop' } });
	});

	it('reads numbers and switches from text', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.stateChanged('hm.trv.ACTUAL', '20,5', true), { d3: { actual: 20.5 } });
		assert.deepEqual(m.stateChanged('zigbee.win.contact', 'off', true), { d6: { contact: true } });
	});
});

describe('mapping => commands', () => {
	it('restores the last level when switching on, else the default', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.command('d1', 'on', true), { ok: true, writes: [{ id: 'hm.dim.LEVEL', val: 80 }] });
		m.stateChanged('hm.dim.LEVEL', 35, true);
		m.stateChanged('hm.dim.LEVEL', 0, true);
		assert.deepEqual(m.command('d1', 'on', true), { ok: true, writes: [{ id: 'hm.dim.LEVEL', val: 35 }] });
		assert.deepEqual(m.command('d1', 'on', false), { ok: true, writes: [{ id: 'hm.dim.LEVEL', val: 0 }] });
	});

	it('writes to the separate command state, converted', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.command('d2', 'position', 100), { ok: true, writes: [{ id: 'knx.blind.set', val: 0 }] });
		assert.deepEqual(m.command('d2', 'stop', true), { ok: true, writes: [{ id: 'knx.blind.stop', val: true }] });
		assert.deepEqual(m.command('d5', 'trigger', true), { ok: true, writes: [{ id: 'scene.night', val: true }] });
	});

	it('refuses unknown, read-only, out-of-range and wrongly typed values', () => {
		const m = new Mapper(CFG);
		assert.deepEqual(m.command('d9', 'on', true), { ok: false, err: 'unknown' });
		assert.deepEqual(m.command('d4', 'on', true), { ok: false, err: 'unknown' }); /* disabled */
		assert.deepEqual(m.command('d3', 'actual', 20), { ok: false, err: 'readonly' });
		assert.deepEqual(m.command('d6', 'contact', true), { ok: false, err: 'readonly' });
		assert.deepEqual(m.command('d3', 'setpoint', 26), { ok: false, err: 'range' });
		assert.deepEqual(m.command('d1', 'brightness', true), { ok: false, err: 'range' });
		assert.deepEqual(m.command('d3', 'setpoint', 21.5), { ok: true, writes: [{ id: 'hm.trv.SET', val: 21.5 }] });
	});
});

describe('mapping => helpers', () => {
	it('gives missing and duplicate ids and adds rooms named by devices', () => {
		const r = assignIds({
			rooms: [{ id: 'r4', name: 'Lounge' }],
			devices: [
				{ id: 'd3', enabled: true, name: 'A', room: 'Lounge', type: 'light', favorite: false },
				{ id: '', enabled: true, name: 'B', room: 'Diele ', type: 'light', favorite: false },
				{ id: 'd3', enabled: true, name: 'C', room: '', type: 'light', favorite: false },
			],
			props: [],
		});
		assert.equal(r.changed, true);
		assert.deepEqual(
			r.cfg.devices.map(d => d.id),
			['d3', 'd4', 'd5'],
		);
		assert.deepEqual(r.cfg.rooms, [
			{ id: 'r4', name: 'Lounge' },
			{ id: 'r5', name: 'Diele' },
		]);
		assert.equal(assignIds(r.cfg).changed, false);
	});

	it('parses ranges and tables', () => {
		assert.deepEqual(parseRange('0..255'), [0, 255]);
		assert.deepEqual(parseRange('0-1'), [0, 1]);
		assert.deepEqual(parseRange('-20..40'), [-20, 40]);
		assert.equal(parseRange('5'), undefined);
		assert.deepEqual(parseTable(' 0 = stop ; 1=up;bad;2='), [
			['0', 'stop'],
			['1', 'up'],
		]);
	});

	it('converts values to the type of the target state', () => {
		assert.equal(coerceToType('boolean', 1), true);
		assert.equal(coerceToType('number', true), 1);
		assert.equal(coerceToType('string', 21.5), '21.5');
		assert.equal(coerceToType(undefined, 3), 3);
	});
});
