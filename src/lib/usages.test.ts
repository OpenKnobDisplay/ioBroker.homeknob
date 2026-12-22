import assert from 'node:assert/strict';
import type { Settings } from './settings';
import { usagesOf } from './usages';

const ROOMS = new Map([['enum.rooms.lounge', 'Lounge']]);
const SETTINGS: Settings = {
	rooms: [{ id: 'r1', enum: 'enum.rooms.lounge', name: '', icon: 'sofa' }],
	devices: [
		{
			id: 'd1',
			enabled: true,
			name: 'Blind',
			type: 'blind',
			room: 'enum.rooms.lounge',
			favorite: false,
			p_position: 'hm.0.BLIND.LEVEL',
			p_position_w: 'hm.0.BLIND.TARGET',
			p_stop: 'hm.0.BLIND.STOP',
			p_moving: 'hm.0.BLIND.DIR',
			p_on: 'left.over.from.another.type',
		},
		{
			id: 'd2',
			enabled: false,
			name: 'Lamp',
			type: 'switch',
			room: '',
			favorite: false,
			p_on: 'hm.0.LAMP.STATE',
		},
	],
};

describe('state usages', () => {
	it('names every used state with its access', () => {
		const { version, usages } = usagesOf('homeknob.0', SETTINGS, ROOMS, {});
		assert.equal(version, 1);
		assert.deepEqual(
			usages.map(u => [u.id, u.access?.join('+'), u.active]),
			[
				['enum.rooms.lounge', 'read', undefined],
				['hm.0.BLIND.LEVEL', 'read', true],
				['hm.0.BLIND.TARGET', 'write', true],
				['hm.0.BLIND.STOP', 'write', true],
				['hm.0.BLIND.DIR', 'read', true],
				['hm.0.LAMP.STATE', 'read+write', false],
			],
		);
	});

	it('answers for the wanted ids in the language of the request', () => {
		const { usages } = usagesOf('homeknob.0', SETTINGS, ROOMS, { ids: ['hm.0.LAMP.STATE'], lang: 'de' });
		assert.equal(usages.length, 1);
		assert.deepEqual(usages[0].where, ['Gerät "Lamp"', 'on']);
		assert.equal(usages[0].link, '#tab-instances/config/system.adapter.homeknob.0');
	});
});
