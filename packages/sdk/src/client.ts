/**
 * Client SDK used inside a game frame. Games call these methods; the SDK posts
 * validated protocol messages to the parent portal and receives host commands.
 * Works standalone (no parent) so a game can be developed and tested on its own.
 */
import { PROTOCOL, PROTOCOL_VERSION, validateHostMessage, type Capability, type GameEventType, type HostMessage, type HostPayloadMap, type PayloadMap, type PlayMode, type ControlSettings, type Ghost } from './protocol';

type Handlers = {
  init: (p: HostPayloadMap['HOST_INIT']) => void;
  pause: () => void;
  resume: () => void;
  settings: (p: HostPayloadMap['HOST_SETTINGS']) => void;
  restart: (p: HostPayloadMap['HOST_RESTART']) => void;
  room: (p: HostPayloadMap['HOST_ROOM']) => void;
  /** Return a data URL of what is on screen, or null if there is nothing to share (SOC-016). */
  screenshot: () => string | null;
};

type RevealFaces = { index: number; face: number }[];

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
  /** True when card faces come from the server (SCR-013). */
  serverReveal = false;
  /** The variant this mode requires (daily, events and challenges), if any. */
  fixedVariant: string | undefined;
  controls: ControlSettings = {};
  /** A ghost run to race on this seed, if the host sent one (SOC-011). */
  ghost: Ghost | undefined;
  /** Level a deep link asked for (PLY-028); games honour it only where it is eligible. */
  startLevel: number | undefined;
  private revealSeq = 0;
  private pendingReveals = new Map<number, { resolve: (f: RevealFaces) => void; reject: (e: Error) => void }>();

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
        this.serverReveal = !!p.reveal; this.fixedVariant = p.variant; this.ghost = p.ghost; this.startLevel = p.startLevel; this.applyControls(p.controls ?? {});
        this.handlers.init?.(p); break;
      }
      case 'HOST_RESTART': {
        const p = msg.payload as HostPayloadMap['HOST_RESTART'];
        this.nonce = p.sessionNonce; this.mode = p.mode; this.seed = p.seed;
        this.serverReveal = !!p.reveal; this.fixedVariant = p.variant; this.ghost = p.ghost;
        this.failPendingReveals();
        this.handlers.restart?.(p); break;
      }
      case 'HOST_ROOM': this.handlers.room?.(msg.payload as HostPayloadMap['HOST_ROOM']); break;
      case 'HOST_SCREENSHOT': {
        const { requestId } = msg.payload as HostPayloadMap['HOST_SCREENSHOT'];
        const dataUrl = this.handlers.screenshot?.();
        if (dataUrl) this.emit('GAME_SCREENSHOT', { requestId, dataUrl });
        break;
      }
      case 'HOST_PAUSE': this.handlers.pause?.(); break;
      case 'HOST_RESUME': this.handlers.resume?.(); break;
      case 'HOST_SETTINGS': {
        const p = msg.payload as HostPayloadMap['HOST_SETTINGS'];
        if (p.muted !== undefined) this.muted = p.muted;
        if (p.reducedMotion !== undefined) this.reducedMotion = p.reducedMotion;
        if (p.controls) this.applyControls(p.controls);
        this.handlers.settings?.(p); break;
      }
      case 'HOST_REVEAL': {
        const p = msg.payload as HostPayloadMap['HOST_REVEAL'];
        const pending = this.pendingReveals.get(p.requestId);
        if (!pending) break;
        this.pendingReveals.delete(p.requestId);
        if (p.ok) pending.resolve(p.faces); else pending.reject(new Error(p.error ?? 'reveal failed'));
        break;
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
  /** Send a move in a live room (SOC-002). The host forwards it to the server, which replies with HOST_ROOM. */
  move(move: number) { this.emit('GAME_MOVE', { move }); }
  resumed() { this.emit('GAME_RESUME', {}); }

  /** Ask the host (and so the server) to reveal a card face, or all unmatched faces for a peek hint. */
  reveal(variant: string, action: 'flip' | 'peek', index?: number): Promise<RevealFaces> {
    const requestId = ++this.revealSeq;
    return new Promise((resolve, reject) => {
      this.pendingReveals.set(requestId, { resolve, reject });
      this.emit('GAME_REVEAL', { requestId, variant, action, ...(index !== undefined ? { index } : {}) });
      setTimeout(() => { if (this.pendingReveals.delete(requestId)) reject(new Error('reveal timed out')); }, 10_000);
    });
  }

  /**
   * Player control preferences (PLY-011), applied the same way for every game:
   * remapped keys are translated before the game sees them, and left-handed mode mirrors on-screen controls.
   */
  private remapInstalled = false;
  private applyControls(c: ControlSettings) {
    const keys: Record<string, string> = {};
    for (const [from, to] of Object.entries(c.keys ?? {})) if (typeof to === 'string' && from.length <= 20 && to.length <= 20 && from !== to) keys[from] = to;
    const sensitivity = typeof c.sensitivity === 'number' && Number.isFinite(c.sensitivity) ? Math.min(2, Math.max(0.5, c.sensitivity)) : 1;
    this.controls = { leftHanded: !!c.leftHanded, sensitivity, keys };
    const root = this.win.document?.documentElement;
    if (root) { if (c.leftHanded) root.dataset.hand = 'left'; else delete root.dataset.hand; }
    if (this.remapInstalled) return;
    this.remapInstalled = true;
    const translate = (e: KeyboardEvent) => {
      const to = this.controls.keys?.[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!to || (e as KeyboardEvent & { h5Remapped?: boolean }).h5Remapped) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const ev = new KeyboardEvent(e.type, { key: to, code: to, bubbles: true, cancelable: true, repeat: e.repeat });
      (ev as KeyboardEvent & { h5Remapped?: boolean }).h5Remapped = true;
      (e.target ?? this.win).dispatchEvent(ev);
    };
    this.win.addEventListener('keydown', translate, true);
    this.win.addEventListener('keyup', translate, true);
  }

  /** Multiplier for keyboard/gamepad movement speed (0.5 to 2). */
  get sensitivity(): number { return this.controls.sensitivity ?? 1; }

  private failPendingReveals() {
    for (const p of this.pendingReveals.values()) p.reject(new Error('session restarted'));
    this.pendingReveals.clear();
  }
}
