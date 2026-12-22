/**
 * Keeps the list of ioBroker rooms up to date.
 *
 * Admin asks for the room enums once and keeps the answer until the browser page is loaded again, also for the
 * room pickers of JSON-Config. A room created afterwards would be missing there. So the lists of this adapter ask
 * anew when they open and whenever a room changes; that also renews the answer the room pickers get.
 */
import type { ConfigGenericProps } from '@iobroker/json-config';

type Socket = ConfigGenericProps['oContext']['socket'];
type Enums = Awaited<ReturnType<Socket['getEnums']>>;

const PATTERN = 'enum.rooms.*';

/**
 * Reads the rooms now and after every change.
 *
 * @param socket - Connection of admin
 * @param onRooms - Called with the rooms, first once, then only if a room was added, removed or renamed; with
 *   null if the first reading failed
 * @returns Function that ends watching
 */
export function watchRooms(socket: Socket, onRooms: (rooms: Enums | null) => void): () => void {
	let last: string | null = null;
	let active = true;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const load = async (): Promise<void> => {
		try {
			const rooms = await socket.getEnums('rooms', true);
			/* a device put into a room changes its enum too: that is no reason to build the form anew */
			const now = JSON.stringify(Object.entries(rooms || {}).map(([id, o]) => [id, o?.common?.name]));
			if (active && now !== last) {
				last = now;
				onRooms(rooms || {});
			}
		} catch {
			if (active && last === null) {
				onRooms(null);
			}
		}
	};
	const changed = (): void => {
		if (timer) {
			clearTimeout(timer);
		}
		timer = setTimeout(() => {
			timer = null;
			void load();
		}, 300);
	};

	void load();
	Promise.resolve(socket.subscribeObject(PATTERN, changed)).catch(() => {
		/* without the subscription the list is only read when it opens */
	});
	return () => {
		active = false;
		if (timer) {
			clearTimeout(timer);
		}
		Promise.resolve(socket.unsubscribeObject(PATTERN, changed)).catch(() => {});
	};
}
