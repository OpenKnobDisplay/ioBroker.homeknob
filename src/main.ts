/*
 * Created with @iobroker/create-adapter v4.3.0
 *
 * HomeKnob adapter: lets HomeKnob devices ("knobs") connect over WebSocket (doc/protocol.md) and maps
 * ioBroker states to HomeKnob devices (rooms, devices and properties from the instance settings, which can
 * be filled from a yahka instance).
 */
import * as utils from '@iobroker/adapter-core';
import { Bonjour, type Service } from 'bonjour-service';
import { type StateInfo, suggestDevice } from './lib/detect';
import { COMMANDS, HELP } from './lib/help';
import { type KnobHooks, type KnobRecord, KnobServer, normCode } from './lib/knobServer';
import { type MappingConfig, Mapper, coerceToType } from './lib/mapping';
import { DEFAULT_PORT, KNOB_ID_RE, PROTOCOL_VERSION, WS_PATH } from './lib/protocol';
import {
	type DeviceRow,
	type RoomRow,
	type Settings,
	findRoom,
	fixSettings,
	propField,
	rowFromDevice,
	toMapping,
} from './lib/settings';
import type { KnobStatus, Status } from './lib/status';
import { usagesOf } from './lib/usages';
import { importYahka, roomFromEnums } from './lib/yahkaImport';

/** Service type the knobs look for (`_homeknob._tcp`). */
const MDNS_TYPE = 'homeknob';

class Homeknob extends utils.Adapter {
	private server?: KnobServer;
	private mapper = new Mapper({ rooms: [], devices: [], props: [] });
	private bonjour?: Bonjour;
	private mdnsService?: Service;
	private listening = '';
	/** Id of this server for the knobs (welcome, mDNS): unique per ioBroker installation and instance. */
	private serverId = '';
	private rooms: RoomRow[] = [];
	private roomNames = new Map<string, string>();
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

		/* New rooms and devices get ids, rooms used by devices a row; saving the settings restarts the adapter */
		const enums = await roomEnums(this);
		const fixed = fixSettings(this.settings(), enums.names);
		if (fixed.changed) {
			this.log.info('settings completed (ids, rooms of the devices); saving them');
			await this.updateConfig({ ...fixed.settings });
			return;
		}
		this.rooms = fixed.settings.rooms;
		this.roomNames = enums.names;
		await this.startMapping(toMapping(fixed.settings, enums.names));

		/* knobs prefer the server they are paired with: a test system in the same network needs another id */
		const uuid = (await this.getForeignObjectAsync('system.meta.uuid'))?.native?.uuid;
		const inst = this.namespace.replace('.', '-');
		this.serverId = typeof uuid === 'string' && uuid ? `iobroker-${uuid.slice(0, 8)}-${inst}` : `iobroker-${inst}`;
		const port = Number(this.config.port) || DEFAULT_PORT;
		const bind = typeof this.config.bind === 'string' && this.config.bind ? this.config.bind : '0.0.0.0';
		this.server = new KnobServer(this.hooks(), {
			after: (fn, ms) => {
				const t = this.setTimeout(fn, ms);
				return () => this.clearTimeout(t);
			},
			every: (fn, ms) => {
				const t = this.setInterval(fn, ms);
				return () => this.clearInterval(t);
			},
		});
		try {
			await this.server.start(port, bind);
			this.listening = `${bind}:${port}`;
			this.log.info(`waiting for knobs on ${this.listening}`);
			/* "connected" = the server is ready for knobs; whether a knob is online is in knobs.<id>.online */
			await this.setState('info.connection', true, true);
		} catch (e) {
			this.log.error(`cannot listen on ${bind}:${port}: ${(e as Error).message}`);
			return;
		}
		/* always: the address cannot be entered on the knob, without the announcement it finds no adapter */
		this.announce(port, bind);
	}

	/**
	 * Announces the server in the local network (mDNS, `_homeknob._tcp`), so knobs find it on their own.
	 *
	 * @param port - Port of the server
	 * @param bind - Address the server listens on
	 */
	private announce(port: number, bind: string): void {
		try {
			/* The options go on to multicast-dns, which knows `interface` and `bind`: with the interface alone it would
			   open port 5353 on that address only, which fails or misses the multicast questions of the knobs. */
			const opts = (bind !== '0.0.0.0' ? { interface: bind, bind: '0.0.0.0' } : {}) as ConstructorParameters<
				typeof Bonjour
			>[0];
			this.bonjour = new Bonjour(opts, (err: unknown) => {
				this.log.warn(`mDNS: ${err instanceof Error ? err.message : String(err)}`);
			});
			/* port 5353 not available: bonjour-service does not listen for this, it would end the adapter */
			const { mdns } = (this.bonjour as unknown as { server: { mdns: NodeJS.EventEmitter } }).server;
			mdns.on('error', (err: Error) => {
				this.mdnsService = undefined;
				this.log.warn(`mDNS not available, knobs do not find the adapter: ${err.message}`);
			});
			this.mdnsService = this.bonjour.publish({
				name: `HomeKnob ${this.namespace}`,
				type: MDNS_TYPE,
				port,
				txt: { v: String(PROTOCOL_VERSION), path: WS_PATH, id: this.serverId },
			});
			this.mdnsService.on('error', (err: Error) => this.log.warn(`mDNS: ${err.message}`));
			this.log.info('announcing the adapter in the network (mDNS), knobs find it on their own');
		} catch (e) {
			this.log.warn(`mDNS not available: ${(e as Error).message}`);
		}
	}

	/** Rooms and devices of the instance settings. */
	private settings(): Settings {
		const c = this.config as unknown as Partial<Settings>;
		return {
			rooms: Array.isArray(c.rooms) ? c.rooms : [],
			devices: Array.isArray(c.devices) ? c.devices : [],
			props: Array.isArray(c.props) ? c.props : undefined,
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
			const obj = await this.getForeignObjectAsync(id);
			if (!st && !obj) {
				this.log.warn(`state ${id} does not exist`);
				continue;
			}
			for (const w of this.mapper.setStateUnit(id, obj?.type === 'state' ? obj.common.unit : undefined)) {
				this.log.warn(`settings: ${w}`);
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
		const homeless = this.devicesWithoutRoom();
		if (homeless.length) {
			this.log.warn(
				`${homeless.length} devices without a room are not shown on the knobs (choose a room in the tab Devices): ${homeless.join(', ')}`,
			);
		}
	}

	/** Names of the devices that have no room and are no favourite: the knobs do not show them. */
	private devicesWithoutRoom(): string[] {
		const l = this.mapper.layout;
		const fav = new Set(l.favorites);
		return l.devices.filter(d => !d.room && !fav.has(d.id)).map(d => d.name);
	}

	/** Connects the protocol server to ioBroker objects and states. */
	private hooks(): KnobHooks {
		return {
			serverId: this.serverId,
			serverLabel: `ioBroker · ${this.namespace}`,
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
					`knob ${id} asks to be paired, code ${code} on its screen; type the code in the tab Knobs or write it to ${this.namespace}.knobs.${id}.approve`,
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
			[
				'approve',
				{
					name: 'Confirm pairing: write the code shown on the knob',
					type: 'string',
					role: 'text',
					read: true,
					write: true,
				},
			],
		];
		for (const [s, common] of states) {
			await this.setObjectNotExistsAsync(`knobs.${id}.${s}`, { type: 'state', common, native: {} });
		}
		/* up to 0.0.3 `approve` was a button without the code */
		const approve = await this.getObjectAsync(`knobs.${id}.approve`);
		if (approve?.type === 'state' && approve.common.type !== 'string') {
			await this.extendObjectAsync(`knobs.${id}.approve`, { common: states.find(x => x[0] === 'approve')![1] });
		}
	}

	/**
	 * Messages (sendTo), most of them from the admin page. Commands:
	 * - `help`: description of the commands for AI agents and scripts (lib/help.ts)
	 * - `getStateUsages` `{ ids, lang }`: where the settings use states, shown by admin
	 * - `importYahka` `{ instance, replace, rooms, devices }`: devices of a yahka instance added to the form data
	 * - `addDevice` `{ obj, rooms, devices }`: device suggested for an ioBroker object, added to the form data
	 * - `status`: state of the server and the knobs, shown in the tab Knobs
	 * - `approve` `{ code }`: confirms pairing of the knob that shows this code
	 * - `deleteKnob` `{ id }`: forgets a knob that is not connected
	 * Answers with `native` are put into the form by the admin page; saving applies them.
	 *
	 * @param obj - Message
	 */
	private onMessage(obj: ioBroker.Message): void {
		if (!obj.callback) {
			return;
		}
		const reply = (m: unknown): void => {
			this.sendTo(obj.from, obj.command, m as Record<string, unknown>, obj.callback);
		};
		const run = async (): Promise<unknown> => {
			switch (obj.command) {
				case 'help':
					return { help: HELP, commands: COMMANDS };
				case 'getStateUsages':
					return this.stateUsages(obj.message);
				case 'importYahka':
					return this.importFromYahka(obj.message);
				case 'addDevice':
					return this.addDevice(obj.message);
				case 'status':
					return this.status();
				case 'approve':
					return this.approveCode(obj.message);
				case 'deleteKnob':
					return this.deleteKnob(obj.message);
				default:
					return { error: `unknown command ${obj.command}` };
			}
		};
		void run().then(reply, e => reply({ error: (e as Error).message }));
	}

	/**
	 * Where the saved settings use states and rooms.
	 *
	 * @param msg - `{ ids, lang }`, both optional
	 */
	private async stateUsages(msg: unknown): Promise<ioBroker.StateUsagesAnswer> {
		const request = (typeof msg === 'object' && msg !== null ? msg : {}) as ioBroker.StateUsagesRequest;
		try {
			return usagesOf(this.namespace, this.settings(), (await roomEnums(this)).names, request);
		} catch (e) {
			return { version: 1, usages: [], error: (e as Error).message };
		}
	}

	/** Form data sent by the admin page, or the saved settings where missing. */
	private formData(msg: unknown): Settings & Record<string, unknown> {
		const m = (typeof msg === 'object' && msg !== null ? msg : {}) as Partial<Settings> & Record<string, unknown>;
		const saved = this.settings();
		return {
			...m,
			rooms: Array.isArray(m.rooms) ? m.rooms : saved.rooms,
			devices: Array.isArray(m.devices) ? m.devices : saved.devices,
		};
	}

	/**
	 * Adds the devices of a yahka instance to the form data (or replaces the devices).
	 *
	 * @param msg - Message of `importYahka`
	 */
	private async importFromYahka(msg: unknown): Promise<Record<string, unknown>> {
		const m = this.formData(msg);
		const inst = typeof m.instance === 'string' ? m.instance : '';
		const instance = /^yahka\.\d+$/.test(inst) ? inst : 'yahka.0';
		const yahka = await this.getForeignObjectAsync(`system.adapter.${instance}`);
		if (!yahka) {
			return { error: `${instance} not found` };
		}
		const devices: DeviceRow[] = m.replace === true ? [] : m.devices;
		const enums = await roomEnums(this);
		const firstId = 1 + Math.max(0, ...devices.map(d => Number(/^d(\d+)$/.exec(String(d.id))?.[1] ?? 0)));
		const imp = importYahka(yahka.native, {
			firstId,
			roomOf: id => roomFromEnums(enums.members, id),
			existing: new Set(devices.map(d => d.name)),
		});
		const rows = imp.devices.map(d =>
			rowFromDevice(
				d,
				imp.props.filter(p => p.device === d.id),
			),
		);
		const fixed = fixSettings({ rooms: m.rooms, devices: [...devices, ...rows] }, enums.names);
		for (const line of imp.report) {
			this.log.info(`yahka import: ${line}`);
		}
		const report = `${new Date().toLocaleString()}: ${imp.report.join('\n')}`;
		return {
			native: { rooms: fixed.settings.rooms, devices: fixed.settings.devices, props: [], lastImport: report },
			result: imp.report[0],
		};
	}

	/**
	 * Suggests a device for an ioBroker object and adds it to the form data.
	 *
	 * @param msg - `{ obj, rooms, devices }`
	 */
	private async addDevice(msg: unknown): Promise<Record<string, unknown>> {
		const m = this.formData(msg);
		const id = typeof m.obj === 'string' ? m.obj.trim() : '';
		if (!id) {
			return { error: 'Choose an object first' };
		}
		const root = await this.getForeignObjectAsync(id);
		if (!root) {
			return { error: `${id} not found` };
		}
		const lang = await systemLanguage(this);
		const objs = root.type === 'state' ? { [id]: root } : await this.getForeignObjectsAsync(`${id}.*`, 'state');
		const states: StateInfo[] = Object.values(objs)
			.filter(o => o.type === 'state')
			.map(o => {
				const c = o.common;
				return {
					id: o._id,
					role: c.role,
					type: c.type,
					write: c.write !== false,
					min: c.min,
					max: c.max,
					unit: c.unit,
				};
			});
		/* a scene of the scenes adapter stands for itself: its siblings are other scenes */
		const isScene = root.type === 'state' && root.common.role === 'scene.state';
		/* a single state: look at its siblings too (for example the LEVEL next to a chosen STATE) */
		if (root.type === 'state' && !isScene) {
			const parent = id.split('.').slice(0, -1).join('.');
			const sib = await this.getForeignObjectsAsync(`${parent}.*`, 'state');
			for (const o of Object.values(sib)) {
				if (o._id !== id && o._id.split('.').length === id.split('.').length) {
					const c = o.common;
					states.push({
						id: o._id,
						role: c.role,
						type: c.type,
						write: c.write !== false,
						min: c.min,
						max: c.max,
						unit: c.unit,
					});
				}
			}
		}
		const name = nameOf(
			root.type === 'state' && !isScene
				? ((await this.getForeignObjectAsync(id.split('.').slice(0, -1).join('.'))) ?? root)
				: root,
			lang,
		);
		const sug = suggestDevice(name, String(root.common?.role ?? ''), states);
		if (!sug) {
			return { error: `Nothing usable found below ${id}` };
		}
		const enums = await roomEnums(this);
		const room = roomFromEnums(enums.members, id) || roomFromEnums(enums.members, sug.props[0]?.state ?? '');
		const row: DeviceRow = { id: '', enabled: true, name, type: sug.type, room, favorite: false };
		for (const p of sug.props) {
			row[propField(p.key, 'state')] = p.state;
			if (p.convert) {
				row[propField(p.key, 'convert')] = p.convert;
			}
			if (p.param) {
				row[propField(p.key, 'param')] = p.param;
			}
		}
		const fixed = fixSettings({ rooms: m.rooms, devices: [...m.devices, row] }, enums.names);
		const keys = sug.props.map(p => p.key).join(', ');
		return {
			native: { rooms: fixed.settings.rooms, devices: fixed.settings.devices, wizardObj: '' },
			result: `${name}: ${sug.type} (${keys})`,
		};
	}

	/** State of the server and the knobs, for the admin page and for scripts. */
	private async status(): Promise<Status> {
		const layout = this.mapper.layout;
		const online = new Set(this.server?.onlineKnobs() ?? []);
		const pending = new Set((this.server?.pendingKnobs() ?? []).map(x => x.id));
		const states = await this.getStatesAsync('knobs.*');
		const knobs = (await this.getDevicesAsync()).map((obj): KnobStatus => {
			const id = obj._id.split('.').pop() ?? '';
			const st = (key: string): ioBroker.State | null | undefined =>
				states[`${this.namespace}.knobs.${id}.${key}`];
			const num = (key: string): number | null => {
				const v = st(key)?.val;
				return typeof v === 'number' ? v : null;
			};
			const room = st('room')?.val;
			return {
				id,
				name: typeof obj.common.name === 'string' ? obj.common.name : defaultName(id),
				state: pending.has(id)
					? 'pairing'
					: online.has(id)
						? 'online'
						: obj.native.blocked === true
							? 'blocked'
							: 'offline',
				/* no room: the knob shows its overview of the favourites */
				room: layout.rooms.find(x => x.id === room)?.name ?? '',
				battery: num('battery'),
				charging: st('charging')?.val === true,
				rssi: num('rssi'),
				firmware: String(st('firmware')?.val ?? ''),
				since: st('online')?.lc ?? null,
			};
		});
		return {
			listening: !!this.listening,
			announced: !!this.mdnsService,
			port: Number(this.config.port) || DEFAULT_PORT,
			devices: layout.devices.length,
			rooms: layout.rooms.length,
			withoutRoom: this.devicesWithoutRoom(),
			warnings: this.mapper.warnings,
			knobs,
		};
	}

	/**
	 * Confirms pairing of the knob that shows the code the user typed.
	 *
	 * @param msg - `{ code }`
	 */
	private async approveCode(msg: unknown): Promise<Record<string, unknown>> {
		const code = typeof msg === 'object' && msg !== null ? (msg as { code?: unknown }).code : undefined;
		if (!normCode(code)) {
			return { error: 'Enter the six-digit code shown on the knob' };
		}
		const p = this.server?.pendingByCode(String(code));
		if (!p) {
			return { error: 'No knob waits for pairing with this code' };
		}
		const name = await this.knobName(p.id);
		if (!(await this.server?.approve(p.id, name, String(code)))) {
			return { error: 'No knob waits for pairing with this code' };
		}
		this.log.info(`knob ${p.id} paired in the admin`);
		return { result: `Paired: ${name}`, id: p.id, name };
	}

	/**
	 * Forgets a knob: its key and its states. If it connects again, it has to be paired like a new one.
	 *
	 * @param msg - `{ id }`
	 */
	private async deleteKnob(msg: unknown): Promise<Record<string, unknown>> {
		const id = typeof msg === 'object' && msg !== null ? (msg as { id?: unknown }).id : undefined;
		if (typeof id !== 'string' || !KNOB_ID_RE.test(id) || !(await this.getObjectAsync(`knobs.${id}`))) {
			return { error: 'No such knob' };
		}
		const name = await this.knobName(id);
		if (this.server?.isConnected(id)) {
			return { error: `${name} is connected; only knobs that are not connected can be deleted` };
		}
		await this.delObjectAsync(`knobs.${id}`, { recursive: true });
		this.log.info(`knob ${id} deleted in the admin`);
		return { result: `Deleted: ${name}`, id, name };
	}

	/**
	 * Name of a knob: its object name, or the default name.
	 *
	 * @param id - Knob id
	 */
	private async knobName(id: string): Promise<string> {
		const obj = await this.getObjectAsync(`knobs.${id}`);
		return obj && typeof obj.common.name === 'string' ? obj.common.name : defaultName(id);
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 *
	 * @param callback - Callback function
	 */
	private onUnload(callback: () => void): void {
		try {
			this.mdnsService?.stop?.();
			this.bonjour?.destroy();
		} catch {
			/* ignore */
		}
		const server = this.server;
		this.server = undefined;
		const stop = async (): Promise<void> => {
			await server?.stop();
			await this.setState('info.connection', false, true);
		};
		stop().then(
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
			/* a room id (r1), the room name or the ioBroker room */
			const room = findRoom(this.rooms, this.roomNames, state.val);
			if (!room) {
				this.log.warn(`room ${state.val} is not a room of the knobs`);
				return;
			}
			const n = this.server.show(knob, room);
			if (!n) {
				this.log.info(`no connected knob for ${knob}; room ${state.val} not shown`);
			}
		} else if (what === 'approve' && KNOB_ID_RE.test(knob)) {
			/* the code shown on the knob confirms pairing */
			void this.knobName(knob).then(async name => {
				const ok = await this.server?.approve(knob, name, String(state.val ?? ''));
				this.log.info(ok ? `knob ${knob} paired` : `knob ${knob}: not waiting for pairing or wrong code`);
				await this.setState(`knobs.${knob}.approve`, '', true);
			});
		}
	}
}

/**
 * Language of the ioBroker system (for names in several languages).
 *
 * @param adapter - Adapter instance
 */
async function systemLanguage(adapter: utils.AdapterInstance): Promise<string> {
	return (await adapter.getForeignObjectAsync('system.config'))?.common.language ?? 'en';
}

/**
 * Name of an object in the system language.
 *
 * @param obj - Object
 * @param lang - Language
 */
function nameOf(obj: ioBroker.Object, lang: string): string {
	const n = obj.common?.name as ioBroker.StringOrTranslated | undefined;
	const s = typeof n === 'string' ? n : (n?.[lang as ioBroker.Languages] ?? n?.en ?? '');
	return s || (obj._id.split('.').pop() ?? obj._id);
}

/**
 * ioBroker's room enums: their names, and the enum id of every member object.
 *
 * @param adapter - Adapter instance
 */
async function roomEnums(adapter: utils.AdapterInstance): Promise<{
	names: Map<string, string>;
	members: Map<string, string>;
}> {
	const names = new Map<string, string>();
	const members = new Map<string, string>();
	const lang = await systemLanguage(adapter);
	const enums = await adapter.getForeignObjectsAsync('enum.rooms.*', 'enum');
	for (const e of Object.values(enums)) {
		const name = nameOf(e, lang);
		names.set(e._id, name);
		for (const m of e.common.members ?? []) {
			members.set(m, e._id);
		}
	}
	return { names, members };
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
