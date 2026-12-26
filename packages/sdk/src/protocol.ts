/**
 * H5 Platform game <-> host protocol, version 1.
 * Dependency-free validation so the client SDK stays tiny (Lite Mode friendly).
 * Every message is validated on receipt; invalid messages are dropped and counted, never trusted.
 */
export const PROTOCOL = 'h5p' as const;
export const PROTOCOL_VERSION = 1 as const;
export const MAX_MESSAGE_BYTES = 64 * 1024;
/**
 * GAME_HELLO: the one message a game sends before it has a session. The SDK sends it when it is created, so an engine
 * that creates the SDK late (after the frame's load event, when the host has already sent HOST_INIT) still gets its
 * session: the host answers a hello by sending the current HOST_INIT again. It carries nothing else.
 */
export const GAME_HELLO = 'GAME_HELLO' as const;
export function isHello(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) && Object.keys(raw).length === 3
    && (raw as Record<string, unknown>).protocol === PROTOCOL && (raw as Record<string, unknown>).v === PROTOCOL_VERSION && (raw as Record<string, unknown>).type === GAME_HELLO;
}
export const MAX_SAVE_BYTES = 16 * 1024;
export const MAX_REPLAY_BYTES = 48 * 1024;
/** A player-made level or mini game (STU-011, STU-013): plain settings our own games read, never code. */
export interface Creation { id: string; kind: 'level' | 'mini'; title: string; author: string; config: unknown }
export const MAX_CREATION_BYTES = 16 * 1024;
/** A partner reskin (CMP-004): two colours and a short label the game may show. Never changes rules or scoring. */
export interface Skin { primary: string; accent: string; label: string }
const HEX = /^#[0-9a-f]{6}$/i;
/** A screenshot is the one message allowed to be bigger than MAX_MESSAGE_BYTES (SOC-016). */
export const MAX_SCREENSHOT_BYTES = 1536 * 1024;

export const GAME_EVENTS = [
  'GAME_LOADING', 'GAME_READY', 'GAME_START', 'GAME_PAUSE', 'GAME_RESUME', 'GAME_SCORE_UPDATE',
  'GAME_LEVEL_COMPLETE', 'GAME_OVER', 'GAME_SAVE', 'GAME_ERROR', 'ACHIEVEMENT_UNLOCKED',
  'AD_STARTED', 'AD_COMPLETED', 'AD_FAILED', 'GAME_REVEAL', 'GAME_MOVE', 'GAME_SCREENSHOT', 'GAME_REQUEST',
] as const;
export type GameEventType = (typeof GAME_EVENTS)[number];

export const HOST_COMMANDS = ['HOST_INIT', 'HOST_PAUSE', 'HOST_RESUME', 'HOST_SETTINGS', 'HOST_RESTART', 'HOST_REVEAL', 'HOST_ROOM', 'HOST_SCREENSHOT', 'HOST_RESPONSE', 'HOST_INPUT'] as const;
export type HostCommandType = (typeof HOST_COMMANDS)[number];

/** Capabilities a game may declare in GAME_READY. The portal shows features only for declared capabilities. */
export const CAPABILITIES = ['pause', 'mute', 'save', 'score', 'replay', 'levels', 'achievements', 'daily', 'practice', 'hints', 'keyboard', 'touch', 'gamepad', 'reduced-motion', 'server-reveal', 'multiplayer', 'ghost', 'screenshot', 'identity', 'data'] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** 'room': a live multiplayer room run by the server (SOC-002). The game sends moves and draws the state it is given. */
export type PlayMode = 'ranked' | 'daily' | 'practice' | 'challenge' | 'weekly' | 'monthly' | 'room';

export interface PayloadMap {
  GAME_LOADING: { progress: number };
  GAME_READY: { capabilities: Capability[] };
  GAME_START: { mode: PlayMode };
  GAME_PAUSE: Record<string, never>;
  GAME_RESUME: Record<string, never>;
  GAME_SCORE_UPDATE: { score: number };
  GAME_LEVEL_COMPLETE: { level: number; score: number };
  GAME_OVER: { score: number; durationMs: number; replay?: unknown; assisted?: boolean; stats?: Record<string, number> };
  GAME_SAVE: { data: unknown };
  GAME_ERROR: { code: string; message: string; fatal?: boolean };
  ACHIEVEMENT_UNLOCKED: { id: string };
  AD_STARTED: { placement: string };
  AD_COMPLETED: { placement: string };
  AD_FAILED: { placement: string; reason?: string };
  /** Hidden-information games (SCR-013): ask the server for a card face ('flip') or all unmatched faces ('peek'). */
  GAME_REVEAL: { requestId: number; variant: string; action: 'flip' | 'peek'; index?: number };
  /** A move in a live room (SOC-002), e.g. a column. The server decides whether it is legal. */
  GAME_MOVE: { move: number };
  /** The picture the player asked for (SOC-016): a JPEG or PNG data URL of the game canvas, nothing else. */
  GAME_SCREENSHOT: { requestId: number; dataUrl: string };
  /**
   * Platform services (DEV-007, DEV-009). 'identity' asks for a signed token naming this player for this game only
   * (the game's own server checks it with the platform). 'data.*' reads and writes small per-player values kept for this game.
   */
  GAME_REQUEST: { requestId: number; op: RequestOp; key?: string; value?: unknown };
}
export const REQUEST_OPS = ['identity', 'data.get', 'data.set', 'data.delete', 'data.list', 'room.result'] as const;
export type RequestOp = (typeof REQUEST_OPS)[number];
/** Limits of the per-game data service (DEV-009); the server enforces the same numbers. */
export const DATA_LIMITS = { keyPattern: /^[A-Za-z0-9_.-]{1,64}$/, maxValueBytes: 4096, maxKeys: 50, maxTotalBytes: 65536 } as const;

/** Player control preferences (PLY-011), applied by games that support them. */
export interface ControlSettings { leftHanded?: boolean; sensitivity?: number; keys?: Record<string, string> }

export interface HostPayloadMap {
  /** reveal: card faces come from the server (seed is 0); variant: set when this mode fixes the variant (daily, events, challenges). */
  HOST_INIT: { sessionNonce: string; mode: PlayMode; seed: number; muted: boolean; reducedMotion: boolean; locale: string; save?: unknown; reveal?: boolean; variant?: string; controls?: ControlSettings; ghost?: Ghost; startLevel?: number; creation?: Creation; skin?: Skin };
  HOST_PAUSE: Record<string, never>;
  HOST_RESUME: Record<string, never>;
  HOST_SETTINGS: { muted?: boolean; reducedMotion?: boolean; controls?: ControlSettings };
  HOST_RESTART: { mode: PlayMode; seed: number; sessionNonce: string; reveal?: boolean; variant?: string; ghost?: Ghost; creation?: Creation };
  HOST_REVEAL: { requestId: number; ok: boolean; faces: { index: number; face: number }[]; error?: string };
  /** Live room state from the server. seat: 0 or 1 for players, -1 for spectators. winner: seat, -1 for a draw, null while playing. */
  HOST_ROOM: RoomState;
  /** The player pressed "Share a screenshot". Games with the 'screenshot' capability answer with GAME_SCREENSHOT. */
  HOST_SCREENSHOT: { requestId: number };
  /** The answer to a GAME_REQUEST. */
  HOST_RESPONSE: { requestId: number; ok: boolean; result?: unknown; error?: string };
  /** A button on a paired phone controller (SOC-010). The SDK turns it into the matching key press. */
  HOST_INPUT: { button: PadButton; pressed: boolean };
}

export const PAD_BUTTONS = ['up', 'down', 'left', 'right', 'a', 'b', 'start'] as const;
export type PadButton = (typeof PAD_BUTTONS)[number];
/** Keys the phone controller's buttons press: arrows, Space (A), Enter (B) and Escape (Start). */
export const PAD_KEYS: Record<PadButton, { key: string; code: string }> = { up: { key: 'ArrowUp', code: 'ArrowUp' }, down: { key: 'ArrowDown', code: 'ArrowDown' }, left: { key: 'ArrowLeft', code: 'ArrowLeft' }, right: { key: 'ArrowRight', code: 'ArrowRight' }, a: { key: ' ', code: 'Space' }, b: { key: 'Enter', code: 'Enter' }, start: { key: 'Escape', code: 'Escape' } };

/** A verified earlier run on the same seed, drawn as a ghost to race against (SOC-011). */
export interface Ghost { name: string; replay: unknown }

export interface RoomState {
  seat: number; names: string[]; connected: boolean[]; moves: number[]; turn: number;
  status: 'waiting' | 'playing' | 'over'; winner: number | null; reason?: string; spectators: number;
}

export interface GameMessage<T extends GameEventType = GameEventType> {
  protocol: typeof PROTOCOL; v: typeof PROTOCOL_VERSION; nonce: string; seq: number; type: T; payload: PayloadMap[T];
}
export interface HostMessage<T extends HostCommandType = HostCommandType> {
  protocol: typeof PROTOCOL; v: typeof PROTOCOL_VERSION; type: T; payload: HostPayloadMap[T];
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonNegInt = (v: unknown, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isShortString = (v: unknown, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;
const jsonSize = (v: unknown) => { try { return JSON.stringify(v)?.length ?? 0; } catch { return Infinity; } };
const MODES: PlayMode[] = ['ranked', 'daily', 'practice', 'challenge', 'weekly', 'monthly', 'room'];

function validatePayload(type: GameEventType, p: unknown): string | null {
  if (!isObj(p)) return 'payload must be an object';
  switch (type) {
    case 'GAME_LOADING': return typeof p.progress === 'number' && p.progress >= 0 && p.progress <= 1 ? null : 'progress must be 0..1';
    case 'GAME_READY': return Array.isArray(p.capabilities) && p.capabilities.length <= CAPABILITIES.length && p.capabilities.every((c) => (CAPABILITIES as readonly string[]).includes(c as string)) ? null : 'unknown capability';
    case 'GAME_START': return MODES.includes(p.mode as PlayMode) ? null : 'invalid mode';
    case 'GAME_PAUSE': case 'GAME_RESUME': return null;
    case 'GAME_SCORE_UPDATE': return isNonNegInt(p.score, 1e9) ? null : 'score must be a non-negative integer';
    case 'GAME_LEVEL_COMPLETE': return isNonNegInt(p.level, 1e6) && isNonNegInt(p.score, 1e9) ? null : 'invalid level payload';
    case 'GAME_OVER':
      if (!isNonNegInt(p.score, 1e9)) return 'score must be a non-negative integer';
      if (!isNonNegInt(p.durationMs, 24 * 3600 * 1000)) return 'invalid durationMs';
      if (p.assisted !== undefined && typeof p.assisted !== 'boolean') return 'assisted must be boolean';
      if (p.replay !== undefined && jsonSize(p.replay) > MAX_REPLAY_BYTES) return 'replay too large';
      if (p.stats !== undefined && (!isObj(p.stats) || Object.values(p.stats).some((x) => typeof x !== 'number'))) return 'stats must be numeric';
      return null;
    case 'GAME_SAVE': return jsonSize(p.data) <= MAX_SAVE_BYTES ? null : 'save too large';
    case 'GAME_ERROR': return isShortString(p.code, 64) && typeof p.message === 'string' && p.message.length <= 500 ? null : 'invalid error payload';
    case 'ACHIEVEMENT_UNLOCKED': return isShortString(p.id, 64) ? null : 'invalid achievement id';
    case 'AD_STARTED': case 'AD_COMPLETED': case 'AD_FAILED': return isShortString(p.placement, 64) ? null : 'invalid placement';
    case 'GAME_REVEAL':
      if (!isNonNegInt(p.requestId, 1e9) || !isShortString(p.variant, 32)) return 'invalid reveal request';
      if (p.action === 'flip') return isNonNegInt(p.index, 1000) ? null : 'invalid card index';
      return p.action === 'peek' ? null : 'invalid reveal action';
    case 'GAME_MOVE': return isNonNegInt(p.move, 1000) ? null : 'invalid move';
    case 'GAME_REQUEST':
      if (!isNonNegInt(p.requestId, 1e9) || !(REQUEST_OPS as readonly string[]).includes(p.op as string)) return 'invalid request';
      if (p.op === 'identity' || p.op === 'data.list') return null;
      // Relay rooms (DEV-010): who won, as a seat, or -1 for a draw. Both players must report the same result.
      if (p.op === 'room.result') return p.value === -1 || p.value === 0 || p.value === 1 ? null : 'result must be -1, 0 or 1';
      if (typeof p.key !== 'string' || !DATA_LIMITS.keyPattern.test(p.key)) return 'invalid data key';
      if (p.op === 'data.set' && (p.value === undefined || jsonSize(p.value) > DATA_LIMITS.maxValueBytes)) return 'data value missing or too large';
      return null;
    case 'GAME_SCREENSHOT':
      return isNonNegInt(p.requestId, 1e9) && typeof p.dataUrl === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(p.dataUrl) && p.dataUrl.length <= MAX_SCREENSHOT_BYTES ? null : 'invalid screenshot';
  }
}

export function validateGameMessage(raw: unknown): ValidationResult<GameMessage> {
  if (!isObj(raw)) return { ok: false, error: 'not an object' };
  if (jsonSize(raw) > (raw.type === 'GAME_SCREENSHOT' ? MAX_SCREENSHOT_BYTES + 1024 : MAX_MESSAGE_BYTES)) return { ok: false, error: 'message too large' };
  if (raw.protocol !== PROTOCOL) return { ok: false, error: 'wrong protocol' };
  if (raw.v !== PROTOCOL_VERSION) return { ok: false, error: 'unsupported protocol version' };
  if (!isShortString(raw.nonce, 128)) return { ok: false, error: 'missing nonce' };
  if (!isNonNegInt(raw.seq)) return { ok: false, error: 'invalid seq' };
  if (!(GAME_EVENTS as readonly string[]).includes(raw.type as string)) return { ok: false, error: 'unknown event type' };
  const err = validatePayload(raw.type as GameEventType, raw.payload);
  if (err) return { ok: false, error: err };
  return { ok: true, value: raw as unknown as GameMessage };
}

export function validateHostMessage(raw: unknown): ValidationResult<HostMessage> {
  if (!isObj(raw) || raw.protocol !== PROTOCOL || raw.v !== PROTOCOL_VERSION) return { ok: false, error: 'wrong protocol' };
  if (!(HOST_COMMANDS as readonly string[]).includes(raw.type as string) || !isObj(raw.payload)) return { ok: false, error: 'unknown command' };
  const p = raw.payload;
  if (raw.type === 'HOST_INIT' || raw.type === 'HOST_RESTART') {
    if (!isShortString(p.sessionNonce, 128) || !MODES.includes(p.mode as PlayMode) || !Number.isInteger(p.seed)) return { ok: false, error: 'invalid init' };
    if (p.ghost !== undefined && (!isObj(p.ghost) || !isShortString(p.ghost.name, 40) || jsonSize(p.ghost.replay) > MAX_REPLAY_BYTES)) return { ok: false, error: 'invalid ghost' };
    // PLY-028: a deep link asks to start at a level. The game decides if it is eligible (practice, already reached).
    if (p.startLevel !== undefined && (!Number.isInteger(p.startLevel) || (p.startLevel as number) < 1 || (p.startLevel as number) > 1000)) return { ok: false, error: 'invalid start level' };
    if (p.creation !== undefined && (!isObj(p.creation) || !isShortString(p.creation.id, 64) || !['level', 'mini'].includes(p.creation.kind as string)
      || !isShortString(p.creation.title, 80) || !isShortString(p.creation.author, 40) || jsonSize(p.creation.config) > MAX_CREATION_BYTES)) return { ok: false, error: 'invalid creation' };
    if (p.skin !== undefined && (!isObj(p.skin) || typeof p.skin.primary !== 'string' || !HEX.test(p.skin.primary) || typeof p.skin.accent !== 'string' || !HEX.test(p.skin.accent)
      || !isShortString(p.skin.label, 24))) return { ok: false, error: 'invalid skin' };
  }
  if (raw.type === 'HOST_REVEAL') {
    if (!isNonNegInt(p.requestId, 1e9) || typeof p.ok !== 'boolean' || !Array.isArray(p.faces) || p.faces.length > 1000
      || !p.faces.every((f) => isObj(f) && isNonNegInt(f.index, 1000) && isNonNegInt(f.face, 1000))) return { ok: false, error: 'invalid reveal' };
  }
  if (raw.type === 'HOST_SCREENSHOT' && !isNonNegInt(p.requestId, 1e9)) return { ok: false, error: 'invalid screenshot request' };
  if (raw.type === 'HOST_INPUT' && (!(PAD_BUTTONS as readonly string[]).includes(p.button as string) || typeof p.pressed !== 'boolean')) return { ok: false, error: 'invalid input' };
  if (raw.type === 'HOST_RESPONSE' && (!isNonNegInt(p.requestId, 1e9) || typeof p.ok !== 'boolean' || (p.error !== undefined && typeof p.error !== 'string'))) return { ok: false, error: 'invalid response' };
  if (raw.type === 'HOST_ROOM') {
    const ok = Number.isInteger(p.seat) && (p.seat as number) >= -1 && (p.seat as number) <= 1
      && Array.isArray(p.names) && p.names.length <= 2 && p.names.every((n) => typeof n === 'string' && n.length <= 40)
      && Array.isArray(p.connected) && p.connected.every((c) => typeof c === 'boolean')
      && Array.isArray(p.moves) && p.moves.length <= 500 && p.moves.every((m) => isNonNegInt(m, 1000))
      && (p.turn === 0 || p.turn === 1) && ['waiting', 'playing', 'over'].includes(p.status as string)
      && (p.winner === null || p.winner === -1 || p.winner === 0 || p.winner === 1) && isNonNegInt(p.spectators, 1e6);
    if (!ok) return { ok: false, error: 'invalid room state' };
  }
  return { ok: true, value: raw as unknown as HostMessage };
}

/** Simple token bucket used by the host to cap message floods from a game frame. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(private readonly capacity: number, private readonly refillPerSec: number, private readonly now: () => number = () => Date.now()) {
    this.tokens = capacity;
    this.last = now();
  }
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
