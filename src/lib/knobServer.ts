/**
 * WebSocket server for HomeKnob devices (protocol version 1, doc/protocol.md).
 *
 * Handles connections, pairing, keep-alive and which knob watches which devices. It does not know ioBroker:
 * everything it needs from the outside (stored knobs, layout, values, commands) comes through `KnobHooks`,
 * so it can be tested without a running ioBroker.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import {
	type HelloMsg,
	type InfoMsg,
	type LayoutMsg,
	type ResError,
	type ServerMessage,
	type SetMsg,
	type Values,
	type WatchMsg,
	MAX_MESSAGE_BYTES,
	PROTOCOL_VERSION,
	WS_PATH,
	parseKnobMessage,
} from './protocol';

export const HELLO_TIMEOUT_MS = 10_000;
export const IDLE_TIMEOUT_MS = 60_000;

/** What the server keeps about a paired knob (stored by the adapter). */
export interface KnobRecord {
	id: string;
	name: string;
	keyHash: string; /* sha256 of the key, hex; empty while not paired */
	write: boolean;
	blocked: boolean;
}

/** Everything the server needs from its owner (the adapter, or a test). */
export interface KnobHooks {
	serverId: string;
	/** Name of the server shown on the knob, for example `ioBroker · homeknob.0` (optional). */
	serverLabel?: string;
	getKnob(id: string): Promise<KnobRecord | undefined>;
	saveKnob(rec: KnobRecord): Promise<void>;
	/** A knob asks to be paired; `code` is shown on the knob and must be confirmed by the user. */
	pairingRequested(id: string, code: string, fw: string | undefined): Promise<void>;
	getLayout(): LayoutMsg;
	/** Current values of the given devices. */
	getValues(devices: string[]): Promise<Values>;
	/** Pass a command on; resolves with an error code or undefined (ok). */
	setValue(knob: KnobRecord, msg: SetMsg): Promise<ResError | undefined>;
	onlineChanged(id: string, online: boolean): Promise<void>;
	roomChanged(id: string, room: string | null): Promise<void>;
	info(id: string, msg: InfoMsg): Promise<void>;
	event(id: string, name: string, val: unknown): Promise<void>;
	log: { debug(m: string): void; info(m: string): void; warn(m: string): void };
}

/** Timers of the adapter (ioBroker ends them when the instance stops); each call returns how to end the timer. */
export interface Timers {
	after(fn: () => void, ms: number): () => void;
	every(fn: () => void, ms: number): () => void;
}

interface Session {
	ws: WebSocket;
	knob?: KnobRecord; /* set once the knob is accepted */
	pending?: { id: string; code: string }; /* waiting for the user to confirm pairing */
	watched: Set<string>;
	lastSeen: number;
	endHello?: () => void;
}

/**
 * Hash of a key as stored by the adapter.
 *
 * @param key - Key in base64
 */
export function hashKey(key: string): string {
	return createHash('sha256').update(key, 'utf8').digest('hex');
}

function sameHash(a: string, b: string): boolean {
	const x = Buffer.from(a, 'hex');
	const y = Buffer.from(b, 'hex');
	return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * Text of a WebSocket frame (ws hands over a Buffer, a list of Buffers or an ArrayBuffer).
 *
 * @param data - Frame data
 */
export function rawText(data: RawData): string {
	if (Buffer.isBuffer(data)) {
		return data.toString('utf8');
	}
	if (Array.isArray(data)) {
		return Buffer.concat(data).toString('utf8');
	}
	return Buffer.from(data).toString('utf8');
}

/**
 * Pairing code as typed by the user: digits only, or empty if it cannot be a code.
 *
 * @param code - Typed code
 */
export function normCode(code: unknown): string {
	const c = typeof code === 'string' || typeof code === 'number' ? String(code).replace(/[\s-]/g, '') : '';
	return /^\d{6}$/.test(c) ? c : '';
}

export class KnobServer {
	private wss?: WebSocketServer;
	private readonly sessions = new Set<Session>();
	private endIdle?: () => void;

	public constructor(
		private readonly hooks: KnobHooks,
		private readonly timers: Timers,
	) {}

	/** Port the server listens on (after `start`; 0 picks a free one, useful in tests). */
	public get port(): number {
		const a = this.wss?.address();
		return typeof a === 'object' && a ? a.port : 0;
	}

	/**
	 * Starts listening.
	 *
	 * @param port - TCP port (0 = any free port)
	 * @param host - Address to listen on (default: all)
	 */
	public start(port: number, host?: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const wss = new WebSocketServer({
				port,
				host: host || undefined,
				path: WS_PATH,
				maxPayload: MAX_MESSAGE_BYTES,
			});
			wss.once('listening', () => resolve());
			wss.once('error', reject);
			wss.on('connection', (ws, req) => this.onConnection(ws, req));
			this.wss = wss;
			this.endIdle = this.timers.every(() => this.dropIdle(), 10_000);
		});
	}

	public async stop(): Promise<void> {
		this.endIdle?.();
		for (const s of this.sessions) {
			s.endHello?.();
			s.ws.terminate();
		}
		await new Promise<void>(resolve => (this.wss ? this.wss.close(() => resolve()) : resolve()));
		this.wss = undefined;
	}

	/** Knobs that wait for the user to confirm pairing, with the code on their screen. */
	public pendingKnobs(): Array<{ id: string; code: string }> {
		return [...this.sessions].filter(x => x.pending).map(x => ({ ...x.pending! }));
	}

	/** Ids of the knobs connected and accepted right now. */
	public onlineKnobs(): string[] {
		return [...this.sessions].filter(s => s.knob).map(s => s.knob!.id);
	}

	/**
	 * Is this knob connected, accepted or waiting for its code?
	 *
	 * @param id - Knob id
	 */
	public isConnected(id: string): boolean {
		return [...this.sessions].some(s => s.knob?.id === id || s.pending?.id === id);
	}

	/**
	 * Knob waiting for pairing that shows this code.
	 *
	 * @param code - Code the user typed (spaces are ignored)
	 */
	public pendingByCode(code: string): { id: string; code: string } | undefined {
		const c = normCode(code);
		return c ? this.pendingKnobs().find(p => p.code === c) : undefined;
	}

	/**
	 * The user confirmed pairing with the code shown on the knob: store a new key and tell the knob.
	 *
	 * @param id - Knob id
	 * @param name - Name for the knob
	 * @param code - Code the user typed; must be the code on the knob's screen
	 * @returns false if the knob is not waiting for pairing (any more) or the code is wrong
	 */
	public async approve(id: string, name: string, code: string): Promise<boolean> {
		const s = [...this.sessions].find(x => x.pending?.id === id);
		if (!s || !s.pending || s.pending.code !== normCode(code)) {
			return false;
		}
		const key = randomBytes(18).toString('base64');
		const rec: KnobRecord = { id, name, keyHash: hashKey(key), write: true, blocked: false };
		await this.hooks.saveKnob(rec);
		s.pending = undefined;
		this.send(s, { t: 'paired', key, name, write: rec.write });
		await this.accept(s, rec, undefined);
		return true;
	}

	/** Layout changed: send it to every accepted knob. */
	public broadcastLayout(): void {
		const layout = this.hooks.getLayout();
		for (const s of this.sessions) {
			if (s.knob) {
				this.send(s, layout);
			}
		}
	}

	/**
	 * Values changed: send them to the knobs that watch these devices.
	 *
	 * @param vals - Changed values
	 * @param ack - false while not confirmed by the device
	 */
	public pushValues(vals: Values, ack = true): void {
		for (const s of this.sessions) {
			if (!s.knob) {
				continue;
			}
			const mine: Values = {};
			for (const dev of Object.keys(vals)) {
				if (s.watched.has(dev)) {
					mine[dev] = vals[dev];
				}
			}
			if (Object.keys(mine).length) {
				this.send(s, ack ? { t: 'upd', vals: mine } : { t: 'upd', vals: mine, ack: false });
			}
		}
	}

	/**
	 * Ask a knob (or all) to show a room, for example from a script.
	 *
	 * @param id - Knob id, or 'all'
	 * @param room - Room id
	 */
	public show(id: string, room: string): number {
		let n = 0;
		for (const s of this.sessions) {
			if (s.knob && (id === 'all' || s.knob.id === id)) {
				this.send(s, { t: 'show', room, wake: true });
				n++;
			}
		}
		return n;
	}

	/* ------------------------------------------------------------------ connections */

	private onConnection(ws: WebSocket, req: IncomingMessage): void {
		const s: Session = { ws, watched: new Set(), lastSeen: Date.now() };
		this.sessions.add(s);
		this.hooks.log.debug(`connection from ${req.socket.remoteAddress ?? '?'}`);
		s.endHello = this.timers.after(() => {
			if (!s.knob && !s.pending) {
				ws.close(4000, 'no hello');
			}
		}, HELLO_TIMEOUT_MS);
		ws.on('message', (data, isBinary) => {
			s.lastSeen = Date.now();
			if (isBinary) {
				this.send(s, { t: 'err', err: 'badmsg', msg: 'binary frames are not used' });
				return;
			}
			this.onMessage(s, rawText(data)).catch(e =>
				this.hooks.log.warn(`message from ${s.knob?.id ?? 'unknown knob'} failed: ${(e as Error).message}`),
			);
		});
		ws.on('close', () => {
			s.endHello?.();
			this.sessions.delete(s);
			if (s.knob && !this.onlineKnobs().includes(s.knob.id)) {
				void this.hooks.onlineChanged(s.knob.id, false);
			}
		});
		ws.on('error', e => this.hooks.log.debug(`socket error: ${e.message}`));
	}

	private dropIdle(): void {
		const now = Date.now();
		for (const s of this.sessions) {
			if (now - s.lastSeen > IDLE_TIMEOUT_MS) {
				s.ws.terminate();
			}
		}
	}

	private send(s: Session, msg: ServerMessage): void {
		if (s.ws.readyState === WebSocket.OPEN) {
			s.ws.send(JSON.stringify(msg));
		}
	}

	private async onMessage(s: Session, raw: string): Promise<void> {
		const r = parseKnobMessage(raw);
		if (!r.ok) {
			if (!r.ignore) {
				this.send(s, { t: 'err', err: 'badmsg', msg: r.error });
			}
			return;
		}
		const m = r.msg;
		if (m.t === 'ping') {
			this.send(s, { t: 'pong' });
			return;
		}
		if (m.t === 'pong') {
			return;
		}
		if (m.t === 'hello') {
			await this.onHello(s, m);
			return;
		}
		if (!s.knob) {
			this.send(s, { t: 'err', err: 'notpaired' });
			return;
		}
		switch (m.t) {
			case 'watch':
				await this.onWatch(s, m);
				break;
			case 'set':
				await this.onSet(s, s.knob, m);
				break;
			case 'info':
				await this.hooks.info(s.knob.id, m);
				break;
			case 'event':
				await this.hooks.event(s.knob.id, m.name, m.val);
				break;
		}
	}

	private async onHello(s: Session, m: HelloMsg): Promise<void> {
		s.endHello?.();
		if (m.v < PROTOCOL_VERSION) {
			this.send(s, { t: 'err', err: 'version', msg: `server needs protocol ${PROTOCOL_VERSION}` });
			s.ws.close(4001, 'version');
			return;
		}
		/* A newer connection of the same knob replaces the older one */
		for (const o of this.sessions) {
			if (o !== s && (o.knob?.id === m.knob || o.pending?.id === m.knob)) {
				o.ws.close(4002, 'replaced');
				this.sessions.delete(o);
			}
		}
		const rec = await this.hooks.getKnob(m.knob);
		const base = {
			t: 'welcome' as const,
			v: PROTOCOL_VERSION,
			server: this.hooks.serverId,
			...(this.hooks.serverLabel ? { label: this.hooks.serverLabel } : {}),
		};
		if (rec?.blocked) {
			this.send(s, { ...base, status: 'rejected' });
			return;
		}
		if (rec && rec.keyHash && m.key && sameHash(rec.keyHash, hashKey(m.key))) {
			this.send(s, { ...base, status: 'ok', name: rec.name, write: rec.write });
			await this.accept(s, rec, m.rev);
			return;
		}
		if (rec?.keyHash && m.key) {
			/* Known knob with a wrong key: no new pairing without the user */
			this.send(s, { ...base, status: 'rejected' });
			return;
		}
		const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
		s.pending = { id: m.knob, code };
		this.send(s, { ...base, status: 'pair', code });
		await this.hooks.pairingRequested(m.knob, code, m.fw);
	}

	private async accept(s: Session, rec: KnobRecord, rev: string | undefined): Promise<void> {
		s.knob = rec;
		const layout = this.hooks.getLayout();
		if (rev !== layout.rev) {
			this.send(s, layout);
		}
		await this.hooks.onlineChanged(rec.id, true);
	}

	private async onWatch(s: Session, m: WatchMsg): Promise<void> {
		const layout = this.hooks.getLayout();
		const watched = new Set<string>(m.devices ?? []);
		if (m.room) {
			for (const d of layout.devices) {
				if (d.room === m.room) {
					watched.add(d.id);
				}
			}
		}
		if (m.favorites) {
			layout.favorites.forEach(d => watched.add(d));
		}
		s.watched = watched;
		this.send(s, { t: 'snap', vals: await this.hooks.getValues([...watched]) });
		if (m.room !== undefined) {
			await this.hooks.roomChanged(s.knob!.id, m.room);
		}
	}

	private async onSet(s: Session, rec: KnobRecord, m: SetMsg): Promise<void> {
		let err: ResError | undefined;
		if (!rec.write) {
			err = 'readonly';
		} else {
			try {
				err = await this.hooks.setValue(rec, m);
			} catch (e) {
				this.hooks.log.warn(`command from ${rec.id} failed: ${(e as Error).message}`);
				err = 'failed';
			}
		}
		this.send(s, err ? { t: 'res', n: m.n, ok: false, err } : { t: 'res', n: m.n, ok: true });
	}
}
