/**
 * Client SDK used inside a game frame. Games call these methods; the SDK posts
 * validated protocol messages to the parent portal and receives host commands.
 * Works standalone (no parent) so a game can be developed and tested on its own.
 */
import { PROTOCOL, PROTOCOL_VERSION, validateHostMessage, type Capability, type GameEventType, type HostMessage, type HostPayloadMap, type PayloadMap, type PlayMode } from './protocol';

type Handlers = {
  init: (p: HostPayloadMap['HOST_INIT']) => void;
  pause: () => void;
  resume: () => void;
  settings: (p: HostPayloadMap['HOST_SETTINGS']) => void;
  restart: (p: HostPayloadMap['HOST_RESTART']) => void;
};

export interface SdkOptions { parentOrigin?: string; standaloneSeed?: number; win?: Window }

export class H5Game {
  private seq = 0;
  private nonce = 'standalone';
  private handlers: Partial<Handlers> = {};
  private readonly win: Window;
  private readonly parentOrigin: string;
  readonly embedded: boolean;
  mode: PlayMode = 'practice';
  seed = 1;
  muted = false;
  reducedMotion = false;

  constructor(opts: SdkOptions = {}) {
    this.win = opts.win ?? window;
    this.embedded = this.win.parent !== this.win;
    // The portal origin is passed in the frame URL (?host=...). Messages are only accepted from it.
    const params = new URLSearchParams(this.win.location.search);
    this.parentOrigin = opts.parentOrigin ?? params.get('host') ?? '*';
    this.reducedMotion = this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.seed = opts.standaloneSeed ?? (Date.now() >>> 0);
    this.win.addEventListener('message', (e: MessageEvent) => this.onMessage(e));
    if (!this.embedded) {
      // Standalone: simulate host init on next tick so games have one code path.
      setTimeout(() => this.handlers.init?.({ sessionNonce: 'standalone', mode: 'practice', seed: this.seed, muted: false, reducedMotion: this.reducedMotion, locale: 'en' }), 0);
    }
  }

  private onMessage(e: MessageEvent) {
    if (e.source !== this.win.parent) return;
    if (this.parentOrigin !== '*' && e.origin !== this.parentOrigin) return;
    const res = validateHostMessage(e.data);
    if (!res.ok) return;
    const msg = res.value as HostMessage;
    switch (msg.type) {
      case 'HOST_INIT': {
        const p = msg.payload as HostPayloadMap['HOST_INIT'];
        this.nonce = p.sessionNonce; this.mode = p.mode; this.seed = p.seed; this.muted = p.muted; this.reducedMotion = p.reducedMotion;
        this.handlers.init?.(p); break;
      }
      case 'HOST_RESTART': {
        const p = msg.payload as HostPayloadMap['HOST_RESTART'];
        this.nonce = p.sessionNonce; this.mode = p.mode; this.seed = p.seed;
        this.handlers.restart?.(p); break;
      }
      case 'HOST_PAUSE': this.handlers.pause?.(); break;
      case 'HOST_RESUME': this.handlers.resume?.(); break;
      case 'HOST_SETTINGS': {
        const p = msg.payload as HostPayloadMap['HOST_SETTINGS'];
        if (p.muted !== undefined) this.muted = p.muted;
        if (p.reducedMotion !== undefined) this.reducedMotion = p.reducedMotion;
        this.handlers.settings?.(p); break;
      }
    }
  }

  on<K extends keyof Handlers>(event: K, fn: Handlers[K]): this { this.handlers[event] = fn; return this; }

  emit<T extends GameEventType>(type: T, payload: PayloadMap[T]): void {
    const msg = { protocol: PROTOCOL, v: PROTOCOL_VERSION, nonce: this.nonce, seq: this.seq++, type, payload };
    if (this.embedded) this.win.parent.postMessage(msg, this.parentOrigin);
  }

  loading(progress: number) { this.emit('GAME_LOADING', { progress: Math.max(0, Math.min(1, progress)) }); }
  ready(capabilities: Capability[]) { this.emit('GAME_READY', { capabilities }); }
  start() { this.emit('GAME_START', { mode: this.mode }); }
  score(score: number) { this.emit('GAME_SCORE_UPDATE', { score: Math.max(0, Math.floor(score)) }); }
  levelComplete(level: number, score: number) { this.emit('GAME_LEVEL_COMPLETE', { level, score }); }
  gameOver(p: PayloadMap['GAME_OVER']) { this.emit('GAME_OVER', p); }
  save(data: unknown) { this.emit('GAME_SAVE', { data }); }
  error(code: string, message: string, fatal = false) { this.emit('GAME_ERROR', { code, message, fatal }); }
  paused() { this.emit('GAME_PAUSE', {}); }
  resumed() { this.emit('GAME_RESUME', {}); }
}
