import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Mapper, assignIds } from './mapping';
import { importYahka, roomFromEnums } from './yahkaImport';

const NATIVE: unknown = JSON.parse(
	readFileSync(join(__dirname, '..', '..', 'test', 'fixtures', 'yahka-native.json'), 'utf8'),
);
const ROOMS = new Map([
	['hm-rpc.0.DIM0000001', 'Lounge'],
	['hm-rpc.0.TRV0000001.4', 'Lounge'],
	['hm-rpc.0.BLD0000001.1.LEVEL', 'Atelier'],
]);

describe('yahka import', () => {
	const imp = importYahka(NATIVE, { firstId: 5, roomOf: id => roomFromEnums(ROOMS, id) });
	const byName = (n: string): string => imp.devices.find(d => d.name === n)?.id ?? '';
	const prop = (n: string, key: string): Record<string, unknown> | undefined =>
		imp.props.find(p => p.device === byName(n) && p.key === key) as Record<string, unknown> | undefined;

	it('takes over supported services and reports the rest', () => {
		assert.deepEqual(
			imp.devices.map(d => [d.id, d.type]),
			[
				['d5', 'switch'],
				['d6', 'light'],
				['d7', 'thermostat'],
				['d8', 'blind'],
				['d9', 'sensor'],
			],
		);
		assert.match(imp.report[0], /^5 devices with 9 properties taken over, 1 skipped$/);
		assert.ok(imp.report.some(l => l.includes('Doorbell') && l.includes('not supported')));
		assert.ok(imp.report.some(l => l.includes('OutletInUse not used')));
		assert.ok(imp.report.some(l => l.includes('CurrentHeatingCoolingState not used')));
	});

	it('finds rooms through the state, its channel or its device', () => {
		assert.deepEqual(
			imp.devices.map(d => d.room),
			['', 'Lounge', 'Lounge', 'Atelier', ''],
		);
	});

	it('maps a Homematic dimmer to on (from level) and brightness on the same state', () => {
		assert.deepEqual(prop('Ceiling Lounge', 'on'), {
			device: 'd6',
			key: 'on',
			state: 'hm-rpc.0.DIM0000001.1.LEVEL',
			convert: 'level',
			param: '80',
		});
		assert.equal(prop('Ceiling Lounge', 'brightness')?.state, 'hm-rpc.0.DIM0000001.1.LEVEL');
	});

	it('joins target and current position of a blind and converts the direction', () => {
		const pos = prop('Blind Atelier', 'position');
		assert.equal(pos?.state, 'hm-rpc.0.BLD0000001.1.LEVEL');
		assert.equal(pos?.stateWrite, undefined);
		assert.equal(pos?.ackOnly, true);
		assert.deepEqual(prop('Blind Atelier', 'moving')?.param, '0=stop;1=up;2=down');
		assert.equal(prop('Blind Atelier', 'stop'), undefined); /* disabled in yahka */
	});

	it('takes limits from the characteristic properties', () => {
		const sp = prop('Radiator Lounge', 'setpoint');
		assert.deepEqual([sp?.min, sp?.max, sp?.step], [5, 25, 0.5]);
	});

	it('gives a layout without warnings', () => {
		const m = new Mapper(assignIds({ rooms: [], devices: imp.devices, props: imp.props }).cfg);
		assert.deepEqual(m.warnings, []);
		assert.deepEqual(
			m.layout.rooms.map(r => r.name),
			['Lounge', 'Atelier'],
		);
	});

	it('skips devices that exist already', () => {
		const again = importYahka(NATIVE, { firstId: 10, existing: new Set(['Socket Atelier']) });
		assert.equal(again.devices.length, 4);
		assert.equal(again.devices[0].id, 'd10');
	});

	it('copes with something that is not a yahka configuration', () => {
		assert.deepEqual(importYahka({}, { firstId: 1 }).devices, []);
		assert.deepEqual(importYahka(null, { firstId: 1 }).report, ['no yahka bridge found']);
	});
});
