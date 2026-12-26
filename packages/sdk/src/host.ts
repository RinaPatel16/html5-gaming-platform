/**
 * Host bridge used by the portal's universal player. Accepts messages only from the
 * expected frame window AND the expected games origin, validates schema, nonce,
 * sequence ordering and rate, and exposes a typed event stream plus an inspector log.
 */
import { PROTOCOL, PROTOCOL_VERSION, TokenBucket, isHello, validateGameMessage, type GameMessage, type HostCommandType, type HostPayloadMap } from './protocol';

export interface InspectorEntry { at: number; direction: 'in' | 'out'; type: string; ok: boolean; error?: string; payload?: unknown }

export interface HostBridgeOptions {
  frame: () => Window | null;
  gamesOrigin: string;
  onEvent: (msg: GameMessage) => void;
  onInspect?: (entry: InspectorEntry) => void;
  win?: Window;
  now?: () => number;
}

export class HostBridge {
  private nonce = '';
  private lastSeq = -1;
  /** The last HOST_INIT sent, repeated when a late-created SDK says hello, but only while the game hasn't spoken in that session. */
  private lastInit: unknown = null;
  private heard = false;
  private readonly bucket: TokenBucket;
  private readonly listener: (e: MessageEvent) => void;
  readonly rejected: { count: number } = { count: 0 };
  private readonly win: Window;

  constructor(private readonly opts: HostBridgeOptions) {
    this.win = opts.win ?? window;
    this.bucket = new TokenBucket(120, 60, opts.now);
    this.listener = (e) => this.receive(e.data, e.origin, e.source as Window | null);
    this.win.addEventListener('message', this.listener);
  }

  destroy() { this.win.removeEventListener('message', this.listener); }

  /** Exposed for tests: process a raw message as if it came from (origin, source). */
  receive(data: unknown, origin: string, source: Window | null): boolean {
    const frame = this.opts.frame();
    if (!frame || source !== frame) return false; // not our game frame: ignore silently
    const reject = (error: string) => {
      this.rejected.count++;
      this.opts.onInspect?.({ at: Date.now(), direction: 'in', type: (data as { type?: string })?.type ?? '?', ok: false, error });
      return false;
    };
    if (origin !== this.opts.gamesOrigin) return reject(`unexpected origin ${origin}`);
    if (!this.bucket.take()) return reject('rate limited');
    if (isHello(data)) {
      this.opts.onInspect?.({ at: Date.now(), direction: 'in', type: 'GAME_HELLO', ok: true });
      if (this.lastInit && !this.heard) this.send('HOST_INIT', this.lastInit as HostPayloadMap['HOST_INIT']);
      return true;
    }
    const res = validateGameMessage(data);
    if (!res.ok) return reject(res.error);
    const msg = res.value;
    if (msg.nonce !== this.nonce) return reject('stale or foreign session nonce');
    if (msg.seq <= this.lastSeq) return reject('replayed or out-of-order seq');
    this.lastSeq = msg.seq;
    this.heard = true;
    this.opts.onInspect?.({ at: Date.now(), direction: 'in', type: msg.type, ok: true, payload: msg.payload });
    this.opts.onEvent(msg);
    return true;
  }

  send<T extends HostCommandType>(type: T, payload: HostPayloadMap[T]) {
    if (type === 'HOST_INIT' || type === 'HOST_RESTART') {
      this.nonce = (payload as { sessionNonce: string }).sessionNonce;
      this.lastSeq = -1;
    }
    if (type === 'HOST_INIT' || type === 'HOST_RESTART') { this.lastInit = type === 'HOST_INIT' ? payload : null; this.heard = false; }
    const frame = this.opts.frame();
    frame?.postMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type, payload }, this.opts.gamesOrigin);
    this.opts.onInspect?.({ at: Date.now(), direction: 'out', type, ok: true, payload });
  }
}
