/** The answer to the message `status`: what the tab "Knobs" of the settings shows. */

/** One knob that has ever connected */
export interface KnobStatus {
	id: string;
	name: string;
	/** `pairing` = it shows a code and waits until the user types it */
	state: 'online' | 'offline' | 'pairing' | 'blocked';
	/** Name of the room on its screen, '' = its overview */
	room: string;
	/** Percent */
	battery: number | null;
	charging: boolean;
	/** Wi-Fi signal in dBm */
	rssi: number | null;
	firmware: string;
	/** Time (ms) since when it is connected or not */
	since: number | null;
}

/** State of the server, of the saved settings and of the knobs */
export interface Status {
	listening: boolean;
	/** Announced in the network, so knobs find the adapter */
	announced: boolean;
	port: number;
	devices: number;
	rooms: number;
	/** Names of the devices the knobs do not show, as they have no room */
	withoutRoom: string[];
	/** Problems found in the settings, English */
	warnings: string[];
	knobs: KnobStatus[];
}
