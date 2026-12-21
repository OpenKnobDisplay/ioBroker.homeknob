/*
 * Created with @iobroker/create-adapter v4.3.0
 *
 * HomeKnob adapter: lets HomeKnob devices ("knobs") connect over WebSocket (doc/protocol.md) and will map
 * ioBroker states to HomeKnob devices. This first version handles connections, pairing and the per-knob
 * states; the mapping of states to devices (layout, values, commands) follows.
 */
import * as utils from '@iobroker/adapter-core';
import { type KnobHooks, type KnobRecord, KnobServer } from './lib/knobServer';
import { type LayoutMsg, DEFAULT_PORT, KNOB_ID_RE } from './lib/protocol';

/** Layout until the mapping exists: no rooms, no devices. */
const EMPTY_LAYOUT: LayoutMsg = { t: 'layout', rev: '0', rooms: [], favorites: [], devices: [] };

class Homeknob extends utils.Adapter {
	private server?: KnobServer;

	public constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({
			...options,
			name: 'homeknob',
		});
		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('unload', this.onUnload.bind(this));
	}

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	private async onReady(): Promise<void> {
		await this.setState('info.connection', false, true);
		await this.setObjectNotExistsAsync('knobs', {
			type: 'folder',
			common: { name: 'Knobs' },
			native: {},
		});
		await this.setObjectNotExistsAsync('knobs.all.room', {
			type: 'state',
			common: {
				name: 'Show room on all knobs',
				type: 'string',
				role: 'text',
				read: true,
				write: true,
			},
			native: {},
		});
		/* Knobs from an earlier run are offline until they connect again */
		const knobs = await this.getDevicesAsync();
		for (const d of knobs) {
			const id = d._id.split('.').pop() ?? '';
			if (KNOB_ID_RE.test(id)) {
				await this.setState(`knobs.${id}.online`, false, true);
			}
		}
		this.subscribeStates('knobs.*');

		const port = Number(this.config.port) || DEFAULT_PORT;
		this.server = new KnobServer(this.hooks());
		try {
			await this.server.start(port);
			this.log.info(`waiting for knobs on port ${port}`);
		} catch (e) {
			this.log.error(`cannot listen on port ${port}: ${(e as Error).message}`);
		}
	}

	/** Connects the protocol server to ioBroker objects and states. */
	private hooks(): KnobHooks {
		return {
			serverId: `iobroker-${this.namespace.replace('.', '-')}`,
			getKnob: async id => {
				const obj = await this.getObjectAsync(`knobs.${id}`);
				if (!obj) {
					return undefined;
				}
				const n = obj.native as Partial<KnobRecord>;
				return {
					id,
					name: typeof obj.common.name === 'string' ? obj.common.name : defaultName(id),
					keyHash: n.keyHash ?? '',
					write: n.write !== false,
					blocked: n.blocked === true,
				};
			},
			saveKnob: async rec => {
				await this.ensureKnobObjects(rec.id);
				await this.extendObjectAsync(`knobs.${rec.id}`, {
					common: { name: rec.name },
					native: { keyHash: rec.keyHash, write: rec.write, blocked: rec.blocked },
				});
				await this.setState(`knobs.${rec.id}.pairingCode`, '', true);
			},
			pairingRequested: async (id, code, fw) => {
				await this.ensureKnobObjects(id);
				await this.setState(`knobs.${id}.pairingCode`, code, true);
				if (fw) {
					await this.setState(`knobs.${id}.firmware`, fw, true);
				}
				this.log.info(
					`knob ${id} asks to be paired, code ${code} on its screen; confirm with ${this.namespace}.knobs.${id}.approve`,
				);
			},
			getLayout: () => EMPTY_LAYOUT,
			getValues: () => Promise.resolve({}),
			setValue: () => Promise.resolve('unknown'),
			onlineChanged: async (id, online) => {
				await this.setState(`knobs.${id}.online`, online, true);
				await this.setState('info.connection', (this.server?.onlineKnobs().length ?? 0) > 0, true);
			},
			roomChanged: async (id, room) => {
				await this.setState(`knobs.${id}.room`, room ?? '', true);
			},
			info: async (id, m) => {
				if (m.battery !== undefined) {
					await this.setState(`knobs.${id}.battery`, m.battery, true);
				}
				if (m.charging !== undefined) {
					await this.setState(`knobs.${id}.charging`, m.charging, true);
				}
				if (m.rssi !== undefined) {
					await this.setState(`knobs.${id}.rssi`, m.rssi, true);
				}
				if (m.fw !== undefined) {
					await this.setState(`knobs.${id}.firmware`, m.fw, true);
				}
			},
			event: async (id, name, val) => {
				const safe = name.replace(this.FORBIDDEN_CHARS, '_').replace(/\./g, '_');
				await this.setObjectNotExistsAsync(`knobs.${id}.events.${safe}`, {
					type: 'state',
					common: { name: `Event ${name}`, type: 'mixed', role: 'value', read: true, write: false },
					native: {},
				});
				await this.setState(`knobs.${id}.events.${safe}`, (val ?? true) as ioBroker.StateValue, true);
			},
			log: this.log,
		};
	}

	/**
	 * Creates the device object of a knob and its states (if missing).
	 *
	 * @param id - Knob id
	 */
	private async ensureKnobObjects(id: string): Promise<void> {
		await this.setObjectNotExistsAsync(`knobs.${id}`, {
			type: 'device',
			common: { name: defaultName(id) },
			native: { keyHash: '', write: true, blocked: false },
		});
		const states: Array<[string, ioBroker.StateCommon]> = [
			['online', { name: 'Connected', type: 'boolean', role: 'indicator.reachable', read: true, write: false }],
			[
				'room',
				{
					name: 'Room on screen (write to show a room)',
					type: 'string',
					role: 'text',
					read: true,
					write: true,
				},
			],
			[
				'battery',
				{
					name: 'Battery',
					type: 'number',
					role: 'value.battery',
					unit: '%',
					min: 0,
					max: 100,
					read: true,
					write: false,
				},
			],
			['charging', { name: 'Charging', type: 'boolean', role: 'indicator', read: true, write: false }],
			['rssi', { name: 'Wi-Fi signal', type: 'number', role: 'value', unit: 'dBm', read: true, write: false }],
			['firmware', { name: 'Firmware', type: 'string', role: 'info.firmware', read: true, write: false }],
			[
				'pairingCode',
				{ name: 'Pairing code shown on the knob', type: 'string', role: 'text', read: true, write: false },
			],
			['approve', { name: 'Confirm pairing', type: 'boolean', role: 'button', read: false, write: true }],
		];
		for (const [s, common] of states) {
			await this.setObjectNotExistsAsync(`knobs.${id}.${s}`, { type: 'state', common, native: {} });
		}
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 *
	 * @param callback - Callback function
	 */
	private onUnload(callback: () => void): void {
		const server = this.server;
		this.server = undefined;
		if (!server) {
			callback();
			return;
		}
		server.stop().then(
			() => callback(),
			e => {
				this.log.error(`Error during unloading: ${(e as Error).message}`);
				callback();
			},
		);
	}

	/**
	 * Is called if a subscribed state changes
	 *
	 * @param id - State ID
	 * @param state - State object
	 */
	private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
		if (!state || state.ack || !this.server) {
			return;
		}
		const parts = id.split('.'); /* homeknob.0.knobs.<knob>.<state> */
		const knob = parts[3];
		const what = parts[4];
		if (parts[2] !== 'knobs' || !knob || !what) {
			return;
		}
		if (what === 'room' && typeof state.val === 'string' && state.val) {
			const n = this.server.show(knob, state.val);
			if (!n) {
				this.log.info(`no connected knob for ${knob}; room ${state.val} not shown`);
			}
		} else if (what === 'approve' && KNOB_ID_RE.test(knob)) {
			void this.getObjectAsync(`knobs.${knob}`).then(async obj => {
				const name = obj && typeof obj.common.name === 'string' ? obj.common.name : defaultName(knob);
				const ok = await this.server?.approve(knob, name);
				this.log.info(ok ? `knob ${knob} paired` : `knob ${knob} is not waiting for pairing`);
			});
		}
	}
}

/**
 * Name of a new knob: "Knob" and the last four digits of its id.
 *
 * @param id - Knob id
 */
function defaultName(id: string): string {
	return `Knob ${id.slice(-4)}`;
}

if (require.main !== module) {
	// Export the constructor in compact mode
	module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Homeknob(options);
} else {
	// otherwise start the instance directly
	(() => new Homeknob())();
}
