/**
 * Client SDK used inside a game frame. Games call these methods; the SDK posts
 * validated protocol messages to the parent portal and receives host commands.
 * Works standalone (no parent) so a game can be developed and tested on its own.
 */
import { selectBridge, toBridgeEvents, type PortalBridge } from './bridge';
import { GAME_HELLO, PAD_KEYS, PROTOCOL, PROTOCOL_VERSION, validateHostMessage, type Capability, type GameEventType, type HostMessage, type HostPayloadMap, type PayloadMap, type PlayMode, type ControlSettings, type Ghost, type RequestOp, type Creation, type Skin } from './protocol';

/** token is null when the game runs on its own, outside the platform. */
export interface Identity { token: string | null; playerId: string; name: string | null; guest: boolean }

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
  /** Set when the game runs outside Joyloop through the publishing bridge (CMP-002). */
  readonly bridge: PortalBridge | null;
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
  /** A player-made level or mini game to play instead of the built-in content (STU-011, STU-013). */
  creation: Creation | undefined;
  /** A partner reskin, if the site set one (CMP-004): colours and a label only. */
  skin: Skin | undefined;
  private revealSeq = 0;
  private pendingReveals = new Map<number, { resolve: (f: RevealFaces) => void; reject: (e: Error) => void }>();
  private requestSeq = 0;
  private pendingRequests = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  /** Standalone (not embedded) runs keep data in memory so a game can be tested without the platform. */
  private localData = new Map<string, unknown>();

  constructor(opts: SdkOptions = {}) {
    this.win = opts.win ?? window;
    this.bridge = selectBridge(this.win);
    this.embedded = !this.bridge && this.win.parent !== this.win;
    // The portal origin is passed in the frame URL (?host=...). Messages are only accepted from it.
    const params = new URLSearchParams(this.win.location.search);
    this.parentOrigin = opts.parentOrigin ?? params.get('host') ?? '*';
    this.reducedMotion = this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.seed = opts.standaloneSeed ?? (Date.now() >>> 0);
    this.win.addEventListener('message', (e: MessageEvent) => this.onMessage(e));
    this.bridge?.listen?.((c) => {
      if (c === 'pause') this.handlers.pause?.();
      else if (c === 'resume') this.handlers.resume?.();
      else { this.muted = c === 'mute'; this.handlers.settings?.({ muted: this.muted, reducedMotion: this.reducedMotion }); }
    });
    // Say hello, so a host that already sent HOST_INIT (before this SDK existed) sends it again.
    if (this.embedded) this.win.parent.postMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: GAME_HELLO }, this.parentOrigin);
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
        if (p.sessionNonce === this.nonce) break; // the same session again (an answer to our hello): already started
        this.nonce = p.sessionNonce; this.mode = p.mode; this.seed = p.seed; this.muted = p.muted; this.reducedMotion = p.reducedMotion;
        this.serverReveal = !!p.reveal; this.fixedVariant = p.variant; this.ghost = p.ghost; this.startLevel = p.startLevel; this.creation = p.creation; this.skin = p.skin; this.applyControls(p.controls ?? {});
        this.handlers.init?.(p); break;
      }
      case 'HOST_RESTART': {
        const p = msg.payload as HostPayloadMap['HOST_RESTART'];
        this.nonce = p.sessionNonce; this.mode = p.mode; this.seed = p.seed;
        this.serverReveal = !!p.reveal; this.fixedVariant = p.variant; this.ghost = p.ghost; if (p.creation) this.creation = p.creation;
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
      case 'HOST_INPUT': {
        // SOC-010: a phone controller button becomes the same key press a keyboard would make.
        const p = msg.payload as HostPayloadMap['HOST_INPUT'];
        const k = PAD_KEYS[p.button];
        const doc = this.win.document;
        const target = doc.activeElement ?? doc.body;
        const ev = new KeyboardEvent(p.pressed ? 'keydown' : 'keyup', { key: k.key, code: k.code, bubbles: true, cancelable: true });
        const notHandled = (target ?? this.win).dispatchEvent(ev);
        // A made-up key press doesn't press buttons by itself, so A and B press the focused button, as Space and Enter would.
        if (p.pressed && notHandled && (p.button === 'a' || p.button === 'b') && target && typeof (target as HTMLElement).click === 'function' && (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button')) (target as HTMLElement).click();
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
      case 'HOST_RESPONSE': {
        const p = msg.payload as HostPayloadMap['HOST_RESPONSE'];
        const pending = this.pendingRequests.get(p.requestId);
        if (!pending) break;
        this.pendingRequests.delete(p.requestId);
        if (p.ok) pending.resolve(p.result); else pending.reject(new Error(p.error ?? 'request failed'));
        break;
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
    else if (this.bridge) for (const [name, data] of toBridgeEvents(type, payload as Record<string, unknown>)) this.bridge.event(name, data);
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

  private request(op: RequestOp, key?: string, value?: unknown): Promise<unknown> {
    if (!this.embedded) {
      if (op === 'identity') return Promise.resolve({ token: null, playerId: 'standalone', name: null, guest: true });
      const st = this.bridge?.storage;
      if (st) {
        // Bridge builds keep saves on the device (localStorage), so progress survives a reload.
        if (op === 'data.get') { const v = st.getItem(key!); return Promise.resolve(v === null ? null : JSON.parse(v)); }
        if (op === 'data.set') { st.setItem(key!, JSON.stringify(value)); return Promise.resolve(true); }
        if (op === 'data.delete') { st.removeItem(key!); return Promise.resolve(true); }
        if (op === 'data.list') return Promise.resolve(st.keys());
      }
      if (op === 'data.get') return Promise.resolve(this.localData.get(key!) ?? null);
      if (op === 'data.set') { this.localData.set(key!, value); return Promise.resolve(true); }
      if (op === 'data.delete') { this.localData.delete(key!); return Promise.resolve(true); }
      if (op === 'room.result') return Promise.resolve(true);
      return Promise.resolve([...this.localData.keys()]);
    }
    const requestId = ++this.requestSeq;
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject });
      this.emit('GAME_REQUEST', { requestId, op, ...(key !== undefined ? { key } : {}), ...(value !== undefined ? { value } : {}) });
      setTimeout(() => { if (this.pendingRequests.delete(requestId)) reject(new Error('request timed out')); }, 10_000);
    });
  }
  /**
   * A signed identity token for this player and this game only (DEV-007). Send it to your own server and check it
   * with the platform's verify endpoint; never trust a player id the browser sends on its own.
   */
  identity(): Promise<Identity> { return this.request('identity') as Promise<Identity>; }
  /** Small per-player values stored by the platform for this game (DEV-009): 50 keys, 4 KB each, 64 KB in all. */
  readonly data = {
    get: <T = unknown>(key: string) => this.request('data.get', key) as Promise<T | null>,
    set: (key: string, value: unknown) => this.request('data.set', key, value) as Promise<true>,
    delete: (key: string) => this.request('data.delete', key) as Promise<true>,
    list: () => this.request('data.list') as Promise<string[]>,
  };

  /** Relay rooms (DEV-010): report who won (seat 0 or 1, or -1 for a draw). The result stands only if both players agree. */
  reportResult(winner: -1 | 0 | 1): Promise<true> { return this.request('room.result', undefined, winner) as Promise<true>; }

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
    for (const p of this.pendingRequests.values()) p.reject(new Error('session restarted'));
    this.pendingRequests.clear();
  }
}
