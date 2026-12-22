/**
 * Where the devices of the settings use states: the answer to the message `getStateUsages`, with which admin
 * marks used states and warns before one is deleted.
 */
import { keyAccess } from './mapping';
import { type RoomRow, type Settings, propsOfRow, roomName } from './settings';

/** Words of the places, by language */
const WORDS: Record<ioBroker.Languages, { device: string; room: string }> = {
	en: { device: 'Device', room: 'Room' },
	de: { device: 'Gerät', room: 'Raum' },
	ru: { device: 'Устройство', room: 'Комната' },
	pt: { device: 'Dispositivo', room: 'Divisão' },
	nl: { device: 'Apparaat', room: 'Kamer' },
	fr: { device: 'Appareil', room: 'Pièce' },
	it: { device: 'Dispositivo', room: 'Stanza' },
	es: { device: 'Dispositivo', room: 'Habitación' },
	pl: { device: 'Urządzenie', room: 'Pomieszczenie' },
	uk: { device: 'Пристрій', room: 'Кімната' },
	'zh-cn': { device: '设备', room: '房间' },
};

/**
 * Usages of states and rooms in the settings, one entry per place.
 *
 * @param namespace - Instance, for example `homeknob.0`
 * @param s - Settings of the instance
 * @param enumNames - Names of the ioBroker rooms
 * @param request - Which ids are asked for (none = all) and the language of the texts
 */
export function usagesOf(
	namespace: string,
	s: Settings,
	enumNames: Map<string, string>,
	request: ioBroker.StateUsagesRequest,
): ioBroker.StateUsagesAnswer {
	const w = WORDS[request.lang ?? 'en'] ?? WORDS.en;
	const wanted = Array.isArray(request.ids) ? new Set(request.ids) : undefined;
	const link = `#tab-instances/config/system.adapter.${namespace}`;
	const usages: ioBroker.StateUsage[] = [];
	const add = (u: Omit<ioBroker.StateUsage, 'link'>): void => {
		if (!wanted || wanted.has(u.id)) {
			usages.push({ ...u, link });
		}
	};
	const roomOf = (r: RoomRow): string => `${w.room} "${roomName(r, enumNames)}"`;
	for (const r of s.rooms) {
		if (r.enum) {
			add({ id: r.enum, access: ['read'], where: [roomOf(r)] });
		}
	}
	for (const d of s.devices) {
		const place = [`${w.device} "${d.name || d.id}"`];
		const active = d.enabled !== false;
		for (const p of propsOfRow(d)) {
			const { read, write } = keyAccess(p.key);
			const access: ioBroker.StateUsage['access'] = [];
			if (read) {
				access.push('read');
			}
			if (write && !p.stateWrite) {
				access.push('write');
			}
			add({ id: p.state, access, where: [...place, p.key], active });
			if (write && p.stateWrite) {
				add({ id: p.stateWrite, access: ['write'], where: [...place, p.key], active });
			}
		}
	}
	return { version: 1, usages };
}
