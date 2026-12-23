import assert from 'node:assert/strict';
import { suggestDevice } from './detect';

describe('detect', () => {
	it('finds a dimmer by state names', () => {
		const s = suggestDevice('Deckenlicht', '', [
			{ id: 'hm.0.ABC.4.LEVEL', type: 'number', write: true, min: 0, max: 100 },
			{ id: 'hm.0.ABC.4.WORKING', type: 'boolean', write: false },
		]);
		assert.equal(s?.type, 'light');
		assert.deepEqual(s?.props, [
			{ key: 'on', state: 'hm.0.ABC.4.LEVEL', convert: 'level' },
			{ key: 'brightness', state: 'hm.0.ABC.4.LEVEL' },
		]);
	});

	it('finds a scene of the scenes adapter', () => {
		const s = suggestDevice('Movie night', 'scene.state', [
			{ id: 'scene.0.movie_night', role: 'scene.state', type: 'boolean', write: true },
		]);
		assert.deepEqual(s, { type: 'scene', props: [{ key: 'trigger', state: 'scene.0.movie_night' }] });
	});

	it('finds a blind and scales 0..1', () => {
		const s = suggestDevice('Rollladen Diele', '', [
			{ id: 'x.LEVEL', type: 'number', write: true, min: 0, max: 1 },
			{ id: 'x.STOP', type: 'boolean', write: true },
		]);
		assert.equal(s?.type, 'blind');
		assert.deepEqual(s?.props, [
			{ key: 'position', state: 'x.LEVEL', convert: 'scale', param: '0..1' },
			{ key: 'stop', state: 'x.STOP' },
		]);
	});

	it('finds working and direction of a blind', () => {
		const s = suggestDevice('Rollladen Diele', '', [
			{ id: 'x.LEVEL', type: 'number', write: true, min: 0, max: 100 },
			{ id: 'x.DIRECTION', type: 'number', write: false },
			{ id: 'x.WORKING', type: 'boolean', write: false },
			{ id: 'x.STOP', type: 'boolean', write: true },
		]);
		assert.equal(s?.type, 'blind');
		assert.deepEqual(s?.props, [
			{ key: 'position', state: 'x.LEVEL' },
			{ key: 'stop', state: 'x.STOP' },
			{ key: 'moving', state: 'x.DIRECTION', convert: 'map', param: '0=stop;1=up;2=down' },
			{ key: 'working', state: 'x.WORKING' },
		]);
	});

	it('finds a thermostat by roles', () => {
		const s = suggestDevice('Heizung', '', [
			{ id: 't.set', role: 'level.temperature', type: 'number', write: true },
			{ id: 't.act', role: 'value.temperature', type: 'number', write: false },
			{ id: 't.hum', role: 'value.humidity', type: 'number', write: false },
		]);
		assert.equal(s?.type, 'thermostat');
		assert.deepEqual(
			s?.props.map(p => [p.key, p.state]),
			[
				['setpoint', 't.set'],
				['actual', 't.act'],
				['humidity', 't.hum'],
			],
		);
	});

	it('tells a switch from a contact', () => {
		assert.equal(suggestDevice('Steckdose', '', [{ id: 'a.STATE', type: 'boolean', write: true }])?.type, 'switch');
		const c = suggestDevice('Fenster', '', [{ id: 'b.STATE', type: 'boolean', write: false }]);
		assert.equal(c?.type, 'sensor');
		assert.equal(c?.props[0].key, 'contact');
	});

	it('gives up on unknown objects', () => {
		assert.equal(suggestDevice('Thing', '', [{ id: 'z.FOO', type: 'string' }]), undefined);
	});
});
