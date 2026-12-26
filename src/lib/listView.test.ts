import assert from 'node:assert/strict';
import { listGroups, selectAfterRemove } from './listView';

const TYPES = ['light', 'switch', 'blind'];
const DEVICES = [
	{ name: 'Spot 10', type: 'light' },
	{ name: 'Blind', type: 'blind' },
	{ name: 'spot 2', type: 'light' },
	{ name: '', type: 'light' },
	{ name: 'Älter', type: 'switch' },
];

describe('device list', () => {
	it('keeps the order of the settings by default', () => {
		assert.deepEqual(listGroups(DEVICES, { byType: false, byName: false }, TYPES), [
			{ type: '', items: [0, 1, 2, 3, 4] },
		]);
		assert.deepEqual(listGroups([], { byType: true, byName: true }, TYPES), []);
	});

	it('sorts by name: numbers by value, umlauts, no name last', () => {
		assert.deepEqual(listGroups(DEVICES, { byType: false, byName: true }, TYPES, 'de'), [
			{ type: '', items: [4, 1, 2, 0, 3] },
		]);
	});

	it('groups by type, alone and sorted by name', () => {
		assert.deepEqual(listGroups(DEVICES, { byType: true, byName: false }, TYPES), [
			{ type: 'light', items: [0, 2, 3] },
			{ type: 'switch', items: [4] },
			{ type: 'blind', items: [1] },
		]);
		assert.deepEqual(listGroups(DEVICES, { byType: true, byName: true }, TYPES, 'de')[0].items, [2, 0, 3]);
	});

	it('shows devices of an unknown type last', () => {
		const groups = listGroups([{ type: 'robot' }, {}, { type: 'blind' }], { byType: true, byName: false }, TYPES);
		assert.deepEqual(
			groups.map(g => g.type),
			['blind', 'robot', '?'],
		);
	});

	it('selects the neighbour in the shown list after deleting', () => {
		const groups = listGroups(DEVICES, { byType: false, byName: true }, TYPES, 'de'); /* 4 1 2 0 3 */
		assert.equal(selectAfterRemove(groups, 1), 1); /* next is 2, moves up by one */
		assert.equal(selectAfterRemove(groups, 2), 0);
		assert.equal(selectAfterRemove(groups, 3), 0); /* last: the one before */
		assert.equal(selectAfterRemove([{ type: '', items: [0] }], 0), 0);
	});
});
