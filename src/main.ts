/*
 * Created with @iobroker/create-adapter v4.3.0
 *
 * HomeKnob adapter: lets HomeKnob devices ("knobs") connect over WebSocket (doc/protocol.md) and maps
 * ioBroker states to HomeKnob devices (rooms, devices and properties from the instance settings, which can
 * be filled from a yahka instance).
 */
import * as utils from '@iobroker/adapter-core';
import { type KnobHooks, type KnobRecord, KnobServer } from './lib/knobServer';
import { type MappingConfig, Mapper, assignIds, coerceToType } from './lib/mapping';
import { DEFAULT_PORT, KNOB_ID_RE } from './lib/protocol';
import { importYahka, roomFromEnums } from './lib/yahkaImport';

class Homeknob extends utils.Adapter {
	private server?: KnobServer;
	private mapper = new Mapper({ rooms: [], devices: [], props: [] });
	/** `common.type` of each state that commands are written to. */
	private readonly writeTypes = new Map<string, string | undefined>();

	public constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({
			...options,
			name: 'homeknob',
		});
		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('message', this.onMessage.bind(this));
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

		/* Rooms and devices without id get one; saving the settings restarts the adapter */
		const fixed = assignIds(this.mappingConfig());
		if (fixed.changed) {
			this.log.info('new rooms or devices got their ids; saving settings');
			await this.updateConfig({ ...fixed.cfg });
			return;
		}
		await this.startMapping(fixed.cfg);

		const port = Number(this.config.port) || DEFAULT_PORT;
		this.server = new KnobServer(this.hooks());
		try {
			await this.server.start(port);
			this.log.info(`waiting for knobs on port ${port}`);
		} catch (e) {
			this.log.error(`cannot listen on port ${port}: ${(e as Error).message}`);
		}
	}

	/** Mapping part of the instance settings. */
	private mappingConfig(): MappingConfig {
		const c = this.config as unknown as Partial<MappingConfig>;
		return {
			rooms: Array.isArray(c.rooms) ? c.rooms : [],
			devices: Array.isArray(c.devices) ? c.devices : [],
			props: Array.isArray(c.props) ? c.props : [],
		};
	}

	/**
	 * Builds the layout, reads the current values and subscribes to the mapped states.
	 *
	 * @param cfg - Mapping with ids
	 */
	private async startMapping(cfg: MappingConfig): Promise<void> {
		this.mapper = new Mapper(cfg);
		for (const w of this.mapper.warnings) {
			this.log.warn(`settings: ${w}`);
		}
		const reads = this.mapper.readStates();
		for (const id of reads) {
			const st = await this.getForeignStateAsync(id);
			const obj = st ? undefined : await this.getForeignObjectAsync(id);
			if (!st && !obj) {
				this.log.warn(`state ${id} does not exist`);
				continue;
			}
			if (st) {
				this.mapper.stateChanged(id, st.val, st.ack);
			}
			await this.subscribeForeignStatesAsync(id);
		}
		for (const id of this.mapper.writeStates()) {
			const obj = await this.getForeignObjectAsync(id);
			if (!obj) {
				this.log.warn(`state ${id} (for commands) does not exist`);
			}
			this.writeTypes.set(id, obj?.type === 'state' ? obj.common.type : undefined);
		}
		this.log.info(
			`${this.mapper.layout.devices.length} devices in ${this.mapper.layout.rooms.length} rooms, ${reads.length} states watched`,
		);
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
			getLayout: () => this.mapper.layout,
			getValues: devs => Promise.resolve(this.mapper.values(devs)),
			setValue: async (knob, m) => {
				const r = this.mapper.command(m.dev, m.key, m.val);
				if (!r.ok) {
					return r.err;
				}
				try {
					for (const w of r.writes) {
						await this.setForeignStateAsync(w.id, coerceToType(this.writeTypes.get(w.id), w.val), false);
					}
				} catch (e) {
					this.log.warn(`command of ${knob.id} for ${m.dev}.${m.key} failed: ${(e as Error).message}`);
					return 'failed';
				}
				this.log.debug(`${knob.id}: ${m.dev}.${m.key} = ${JSON.stringify(m.val)}`);
				return undefined;
			},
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
	 * Messages from the admin page or from scripts (sendTo).
	 * `importYahka`: `{ instance?: 'yahka.0', replace?: boolean, rooms?, devices?, props? }` (current form
	 * data; the saved settings if missing). Answers `{ native: { rooms, devices, props }, result }`, which the
	 * admin page puts into the form; saving it applies the import.
	 *
	 * @param obj - Message
	 */
	private onMessage(obj: ioBroker.Message): void {
		if (obj.command !== 'importYahka' || !obj.callback) {
			return;
		}
		const reply = (m: Record<string, unknown>): void => {
			this.sendTo(obj.from, obj.command, m, obj.callback);
		};
		void this.importFromYahka(obj.message).then(reply, e => reply({ error: (e as Error).message }));
	}

	/**
	 * Builds the mapping with the devices of a yahka instance added (or instead of the current ones).
	 *
	 * @param msg - Message of `importYahka`
	 */
	private async importFromYahka(msg: unknown): Promise<Record<string, unknown>> {
		const m = (typeof msg === 'object' && msg !== null ? msg : {}) as Partial<MappingConfig> & {
			instance?: string;
			replace?: boolean;
		};
		const instance = /^yahka\.\d+$/.test(m.instance ?? '') ? m.instance! : 'yahka.0';
		const yahka = await this.getForeignObjectAsync(`system.adapter.${instance}`);
		if (!yahka) {
			return { error: `${instance} not found` };
		}
		const saved = this.mappingConfig();
		const cur: MappingConfig = m.replace
			? { rooms: Array.isArray(m.rooms) ? m.rooms : saved.rooms, devices: [], props: [] }
			: {
					rooms: Array.isArray(m.rooms) ? m.rooms : saved.rooms,
					devices: Array.isArray(m.devices) ? m.devices : saved.devices,
					props: Array.isArray(m.props) ? m.props : saved.props,
				};
		const members = await roomMembers(this);
		const firstId = 1 + Math.max(0, ...cur.devices.map(d => Number(/^d(\d+)$/.exec(d.id)?.[1] ?? 0)));
		const imp = importYahka(yahka.native, {
			firstId,
			roomOf: id => roomFromEnums(members, id),
			existing: new Set(cur.devices.map(d => d.name)),
		});
		const merged = assignIds({
			rooms: cur.rooms,
			devices: [...cur.devices, ...imp.devices],
			props: [...cur.props, ...imp.props],
		}).cfg;
		for (const line of imp.report) {
			this.log.info(`yahka import: ${line}`);
		}
		return { native: { ...merged }, result: imp.report.join('\n') };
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
		if (!state || !this.server) {
			return;
		}
		if (!id.startsWith(`${this.namespace}.`)) {
			const changed = this.mapper.stateChanged(id, state.val, state.ack);
			if (Object.keys(changed).length > 0) {
				this.server.pushValues(changed, state.ack);
			}
			return;
		}
		if (state.ack) {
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
 * Room names by member object id, from ioBroker's room enums.
 *
 * @param adapter - Adapter instance
 */
async function roomMembers(adapter: utils.AdapterInstance): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	const lang = (await adapter.getForeignObjectAsync('system.config'))?.common.language ?? 'en';
	const enums = await adapter.getForeignObjectsAsync('enum.rooms.*', 'enum');
	for (const e of Object.values(enums)) {
		const n = e.common.name;
		const name = typeof n === 'string' ? n : (n?.[lang] ?? n?.en ?? e._id.split('.').pop() ?? '');
		for (const m of e.common.members ?? []) {
			out.set(m, name);
		}
	}
	return out;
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
