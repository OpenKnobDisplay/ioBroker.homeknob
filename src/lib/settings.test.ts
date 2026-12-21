import assert from 'node:assert/strict';
import { Mapper } from './mapping';
import { type Settings, findRoom, fixSettings, guessIcon, propsOfRow, rowFromDevice, toMapping } from './settings';

const ENUMS = new Map([
	['enum.rooms.lounge', 'Lounge'],
	['enum.rooms.atelier', 'Atelier'],
]);

describe('settings', () => {
	it('gives ids and adds the rooms the devices use', () => {
		const s: Settings = {
			rooms: [{ id: '', enum: 'enum.rooms.atelier', name: '', icon: 'office' }],
			devices: [
				{ id: '', enabled: true, name: 'Lamp', type: 'light', room: 'enum.rooms.lounge', favorite: false },
				{ id: 'd4', enabled: true, name: 'Blind', type: 'blind', room: 'enum.rooms.atelier', favorite: true },
			],
		};
		const { settings, changed } = fixSettings(s, ENUMS);
		assert.equal(changed, true);
		assert.deepEqual(
			settings.rooms.map(r => [r.id, r.enum, r.icon]),
			[
				['r1', 'enum.rooms.atelier', 'office'],
				['r2', 'enum.rooms.lounge', 'sofa'],
			],
		);
		assert.deepEqual(
			settings.devices.map(d => d.id),
			['d5', 'd4'],
		);
		assert.equal(fixSettings(settings, ENUMS).changed, false);
	});

	it('reads only the properties of the device type', () => {
		const props = propsOfRow({
			id: 'd1',
			enabled: true,
			name: 'Lamp',
			type: 'light',
			room: '',
			favorite: false,
			p_on: 'hm.0.LEVEL',
			p_on_conv: 'level',
			p_on_param: '80',
			p_brightness: 'hm.0.LEVEL',
			p_brightness_conv: 'none',
			p_brightness_max: '',
			p_position: 'left.over.from.another.type',
		});
		assert.deepEqual(props, [
			{ device: 'd1', key: 'on', state: 'hm.0.LEVEL', convert: 'level', param: '80' },
			{ device: 'd1', key: 'brightness', state: 'hm.0.LEVEL' },
		]);
	});

	it('round-trips a device through a row', () => {
		const dev = {
			id: 'd2',
			enabled: true,
			name: 'Heat',
			room: 'enum.rooms.lounge',
			type: 'thermostat',
			favorite: false,
		};
		const props = [
			{ device: 'd2', key: 'setpoint', state: 'a.SET', stateWrite: 'a.TARGET', min: 5, max: 25, step: 0.5 },
			{ device: 'd2', key: 'actual', state: 'a.ACT', ackOnly: true },
		];
		assert.deepEqual(propsOfRow(rowFromDevice(dev, props)), props);
	});

	it('builds a working mapping with room names', () => {
		const { settings } = fixSettings(
			{
				rooms: [{ id: 'r1', enum: 'enum.rooms.lounge', name: 'Wohnen', icon: 'sofa' }],
				devices: [
					{
						id: 'd1',
						enabled: true,
						name: 'Lamp',
						type: 'switch',
						room: 'enum.rooms.lounge',
						favorite: true,
						p_on: 's.on',
					},
					{
						id: 'd2',
						enabled: true,
						name: 'Old',
						type: 'switch',
						room: 'Atelier',
						favorite: false,
						p_on: 's.old',
					},
				],
			},
			ENUMS,
		);
		const m = new Mapper(toMapping(settings, ENUMS));
		assert.deepEqual(m.warnings, []);
		assert.deepEqual(
			m.layout.rooms.map(r => r.name),
			['Wohnen', 'Atelier'],
		);
		assert.equal(m.layout.devices[0].room, 'r1');
		assert.deepEqual(m.layout.favorites, ['d1']);
	});

	it('moves the properties of older settings into their devices', () => {
		const { settings, changed } = fixSettings(
			{
				rooms: [],
				devices: [{ id: 'd1', enabled: true, name: 'Lamp', type: 'light', room: '', favorite: false }],
				props: [{ device: 'd1', key: 'brightness', state: 'x.LEVEL', convert: 'scale', param: '0..255' }],
			},
			ENUMS,
		);
		assert.equal(changed, true);
		assert.deepEqual(settings.props, []);
		assert.equal(settings.devices[0].p_brightness, 'x.LEVEL');
		assert.equal(settings.devices[0].p_brightness_param, '0..255');
	});

	it('finds a room by id, name or ioBroker room', () => {
		const rooms = [
			{ id: 'r1', enum: 'enum.rooms.lounge', name: '', icon: 'sofa' },
			{ id: 'r2', enum: 'enum.rooms.diele', name: 'Flur oben', icon: 'house' },
		];
		const names = new Map([
			['enum.rooms.lounge', 'Lounge'],
			['enum.rooms.diele', 'Diele'],
		]);
		assert.equal(findRoom(rooms, names, 'r2'), 'r2');
		assert.equal(findRoom(rooms, names, 'lounge'), 'r1');
		assert.equal(findRoom(rooms, names, 'Flur oben'), 'r2');
		assert.equal(findRoom(rooms, names, 'Diele'), 'r2');
		assert.equal(findRoom(rooms, names, 'enum.rooms.lounge'), 'r1');
		assert.equal(findRoom(rooms, names, 'Atelier'), '');
	});

	it('guesses room icons', () => {
		assert.equal(guessIcon('Lounge'), 'sofa');
		assert.equal(guessIcon('Kinderzimmer'), 'kids');
		assert.equal(guessIcon('Carport OG'), 'garage');
		assert.equal(guessIcon('Atelier'), 'house');
	});
});
