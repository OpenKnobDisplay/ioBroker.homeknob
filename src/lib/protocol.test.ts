import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEVICE_TYPES, type LayoutMsg, parseKnobMessage, valueFits } from './protocol';

const FIXTURES = join(__dirname, '..', '..', 'test', 'fixtures');

function fixture(name: string): string {
	return readFileSync(join(FIXTURES, name), 'utf8');
}

describe('protocol => parseKnobMessage', () => {
	for (const f of readdirSync(FIXTURES).filter(n => n.startsWith('knob-'))) {
		it(`accepts the example ${f}`, () => {
			const r = parseKnobMessage(fixture(f));
			assert.equal(r.ok, true, r.ok ? '' : r.error);
		});
	}

	it('drops unknown fields', () => {
		const r = parseKnobMessage('{"t":"ping","extra":1}');
		assert.deepEqual(r, { ok: true, msg: { t: 'ping' } });
	});

	it('ignores unknown message types', () => {
		const r = parseKnobMessage('{"t":"future"}');
		assert.equal(r.ok, false);
		assert.equal(!r.ok && r.ignore, true);
	});

	const broken: Array<[string, string]> = [
		['not JSON', '{t:'],
		['no type', '{"v":1}'],
		['array', '[1,2]'],
		['bad knob id', '{"t":"hello","v":1,"knob":"knob-1"}'],
		['upper-case knob id', '{"t":"hello","v":1,"knob":"hk-0123456789AB"}'],
		['hello without v', '{"t":"hello","knob":"hk-0123456789ab"}'],
		['set without n', '{"t":"set","dev":"d1","key":"on","val":true}'],
		['set with object value', '{"t":"set","n":1,"dev":"d1","key":"on","val":{}}'],
		['watch with bad devices', '{"t":"watch","devices":[1]}'],
		['info with text battery', '{"t":"info","battery":"80"}'],
		['event without name', '{"t":"event"}'],
	];
	for (const [what, raw] of broken) {
		it(`rejects ${what}`, () => {
			const r = parseKnobMessage(raw);
			assert.equal(r.ok, false);
			assert.equal(!r.ok && r.ignore, false);
		});
	}

	it('rejects messages over 64 KiB', () => {
		const r = parseKnobMessage(`{"t":"event","name":"${'x'.repeat(70_000)}"}`);
		assert.equal(r.ok, false);
	});
});

describe('protocol => layout example', () => {
	const layout = JSON.parse(fixture('server-layout.json')) as LayoutMsg;

	it('uses only known device types and property keys', () => {
		for (const d of layout.devices) {
			const keys = DEVICE_TYPES[d.type] as readonly string[] | undefined;
			assert.ok(keys, `unknown type ${d.type}`);
			for (const k of Object.keys(d.props)) {
				assert.ok(keys.includes(k), `${d.type} has no property ${k}`);
			}
		}
	});

	it('refers only to existing rooms and devices', () => {
		const rooms = new Set(layout.rooms.map(r => r.id));
		const devices = new Set(layout.devices.map(d => d.id));
		for (const d of layout.devices) {
			assert.ok(d.room === null || rooms.has(d.room));
		}
		for (const f of layout.favorites) {
			assert.ok(devices.has(f));
		}
	});
});

describe('protocol => valueFits', () => {
	it('checks numbers against min and max', () => {
		assert.equal(valueFits({ min: 0, max: 100 }, 42), true);
		assert.equal(valueFits({ min: 0, max: 100 }, 101), false);
		assert.equal(valueFits({ min: 5 }, 4.5), false);
	});
	it('checks text against values', () => {
		assert.equal(valueFits({ values: ['auto', 'eco'] }, 'eco'), true);
		assert.equal(valueFits({ values: ['auto', 'eco'] }, 'boost'), false);
	});
});
