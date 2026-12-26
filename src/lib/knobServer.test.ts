import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { type KnobHooks, type KnobRecord, KnobServer, type Timers, rawText } from './knobServer';
import type { LayoutMsg, ServerMessage } from './protocol';

const KNOB = 'hk-0123456789ab';
const LAYOUT: LayoutMsg = {
	t: 'layout',
	rev: 'r1',
	rooms: [{ id: 'r1', name: 'Lounge' }],
	favorites: ['d2'],
	devices: [
		{ id: 'd1', room: 'r1', type: 'light', name: 'Ceiling', props: { on: { w: true } } },
		{ id: 'd2', room: null, type: 'scene', name: 'Good night', props: { trigger: { w: true } } },
	],
};

/** Hooks that keep everything in memory and record what happened. */
function memoryHooks(): KnobHooks & { knobs: Map<string, KnobRecord>; rooms: string[]; online: boolean[] } {
	const knobs = new Map<string, KnobRecord>();
	const rooms: string[] = [];
	const online: boolean[] = [];
	const quiet = (): void => undefined;
	return {
		knobs,
		rooms,
		online,
		serverId: 'test-server',
		serverLabel: 'ioBroker · homeknob.0',
		getKnob: id => Promise.resolve(knobs.get(id)),
		saveKnob: rec => {
			knobs.set(rec.id, rec);
			return Promise.resolve();
		},
		pairingRequested: () => Promise.resolve(),
		getLayout: () => LAYOUT,
		getValues: devs => Promise.resolve(Object.fromEntries(devs.map(d => [d, { on: true }]))),
		setValue: (_k, m) => Promise.resolve(m.dev === 'd1' ? undefined : 'unknown'),
		onlineChanged: (_id, on) => {
			online.push(on);
			return Promise.resolve();
		},
		roomChanged: (_id, room) => {
			rooms.push(room ?? '');
			return Promise.resolve();
		},
		info: () => Promise.resolve(),
		event: () => Promise.resolve(),
		log: { debug: quiet, info: quiet, warn: quiet },
	};
}

/** Test client: collects messages and waits for a given type. */
class Client {
	private readonly got: ServerMessage[] = [];
	private waiter?: { t: string; resolve: (m: ServerMessage) => void };
	public readonly ws: WebSocket;

	public constructor(port: number) {
		this.ws = new WebSocket(`ws://127.0.0.1:${port}/homeknob`);
		this.ws.on('message', d => {
			const m = JSON.parse(rawText(d)) as ServerMessage;
			if (this.waiter && m.t === this.waiter.t) {
				const w = this.waiter;
				this.waiter = undefined;
				w.resolve(m);
			} else {
				this.got.push(m);
			}
		});
	}

	public open(): Promise<void> {
		return new Promise((resolve, reject) => {
			this.ws.once('open', () => resolve());
			this.ws.once('error', reject);
		});
	}

	public send(m: object): void {
		this.ws.send(JSON.stringify(m));
	}

	public next<T extends ServerMessage>(t: T['t']): Promise<T> {
		const i = this.got.findIndex(m => m.t === t);
		if (i >= 0) {
			return Promise.resolve(this.got.splice(i, 1)[0] as T);
		}
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`no ${t} within 2 s`)), 2000);
			this.waiter = {
				t,
				resolve: m => {
					clearTimeout(timer);
					resolve(m as T);
				},
			};
		});
	}

	/**
	 * Received, but not yet taken with next().
	 *
	 * @param t - Message type to wait for
	 */
	public has(t: string): boolean {
		return this.got.some(m => m.t === t);
	}

	public close(): void {
		this.ws.close();
	}
}

const TIMERS: Timers = {
	after: (fn, ms) => {
		const t = setTimeout(fn, ms);
		return () => clearTimeout(t);
	},
	every: (fn, ms) => {
		const t = setInterval(fn, ms);
		return () => clearInterval(t);
	},
};

describe('KnobServer', () => {
	let server: KnobServer;
	let hooks: ReturnType<typeof memoryHooks>;

	beforeEach(async () => {
		hooks = memoryHooks();
		server = new KnobServer(hooks, TIMERS);
		await server.start(0);
	});
	afterEach(async () => {
		await server.stop();
	});

	async function pair(): Promise<string> {
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB });
		const w = await c.next<Extract<ServerMessage, { t: 'welcome' }>>('welcome');
		assert.equal(w.status, 'pair');
		assert.match(w.code ?? '', /^\d{6}$/);
		const wrong = w.code!.slice(0, 5) + String((Number(w.code!.slice(5)) + 1) % 10);
		assert.equal(await server.approve(KNOB, 'Knob Lounge', wrong), false);
		assert.equal(await server.approve(KNOB, 'Knob Lounge', ''), false);
		assert.equal(server.pendingByCode(w.code!)?.id, KNOB);
		assert.equal(await server.approve(KNOB, 'Knob Lounge', w.code!.replace(/(\d{3})/, '$1 ')), true);
		const p = await c.next<Extract<ServerMessage, { t: 'paired' }>>('paired');
		await c.next('layout');
		c.close();
		return p.key;
	}

	it('pairs a new knob after approval and stores only a hash of the key', async () => {
		const key = await pair();
		const rec = hooks.knobs.get(KNOB);
		assert.ok(rec);
		assert.equal(rec.name, 'Knob Lounge');
		assert.notEqual(rec.keyHash, key);
		assert.ok(key.length >= 24);
	});

	it('counts a knob as connected from its code on until it leaves', async () => {
		const c = new Client(server.port);
		await c.open();
		assert.equal(server.isConnected(KNOB), false);
		c.send({ t: 'hello', v: 1, knob: KNOB });
		await c.next('welcome');
		assert.equal(server.isConnected(KNOB), true);
		assert.deepEqual(server.onlineKnobs(), []);
		c.close();
		for (let i = 0; i < 50 && server.isConnected(KNOB); i++) {
			await new Promise(resolve => setTimeout(resolve, 10));
		}
		assert.equal(server.isConnected(KNOB), false);
	});

	it('accepts a paired knob with its key, sends the layout and values', async () => {
		const key = await pair();
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB, key, rev: 'old' });
		const w = await c.next<Extract<ServerMessage, { t: 'welcome' }>>('welcome');
		assert.equal(w.status, 'ok');
		assert.equal(w.name, 'Knob Lounge');
		const l = await c.next<LayoutMsg>('layout');
		assert.equal(l.rev, 'r1');
		c.send({ t: 'watch', room: 'r1', favorites: true });
		const s = await c.next<Extract<ServerMessage, { t: 'snap' }>>('snap');
		assert.deepEqual(Object.keys(s.vals).sort(), ['d1', 'd2']);
		assert.deepEqual(hooks.rooms, ['r1']);
		c.send({ t: 'set', n: 1, dev: 'd1', key: 'on', val: false });
		assert.deepEqual(await c.next('res'), { t: 'res', n: 1, ok: true });
		c.send({ t: 'set', n: 2, dev: 'd9', key: 'on', val: false });
		assert.deepEqual(await c.next('res'), { t: 'res', n: 2, ok: false, err: 'unknown' });
		c.close();
	});

	it('does not send the layout again if the knob has it', async () => {
		const key = await pair();
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB, key, rev: 'r1' });
		await c.next('welcome');
		c.send({ t: 'ping' });
		await c.next('pong'); /* answered after welcome; a layout would have arrived before */
		assert.equal(c.has('layout'), false);
		c.close();
	});

	it('rejects a known knob with a wrong key', async () => {
		await pair();
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB, key: 'wrong' });
		const w = await c.next<Extract<ServerMessage, { t: 'welcome' }>>('welcome');
		assert.equal(w.status, 'rejected');
		c.close();
	});

	it('answers commands of a read-only knob with readonly', async () => {
		const key = await pair();
		hooks.knobs.get(KNOB)!.write = false;
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB, key, rev: 'r1' });
		await c.next('welcome');
		c.send({ t: 'set', n: 7, dev: 'd1', key: 'on', val: true });
		assert.deepEqual(await c.next('res'), { t: 'res', n: 7, ok: false, err: 'readonly' });
		c.close();
	});

	it('refuses everything but hello before pairing', async () => {
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'watch', room: 'r1' });
		const e = await c.next<Extract<ServerMessage, { t: 'err' }>>('err');
		assert.equal(e.err, 'notpaired');
		c.close();
	});

	it('sends value updates only to knobs watching the device, and show on request', async () => {
		const key = await pair();
		const c = new Client(server.port);
		await c.open();
		c.send({ t: 'hello', v: 1, knob: KNOB, key, rev: 'r1' });
		await c.next('welcome');
		c.send({ t: 'watch', room: 'r1' });
		await c.next('snap');
		server.pushValues({ d2: { trigger: true } }); /* not watched */
		server.pushValues({ d1: { on: false } });
		const u = await c.next<Extract<ServerMessage, { t: 'upd' }>>('upd');
		assert.deepEqual(u.vals, { d1: { on: false } });
		assert.equal(server.show('all', 'r1'), 1);
		assert.deepEqual(await c.next('show'), { t: 'show', room: 'r1', wake: true });
		c.close();
	});
});
