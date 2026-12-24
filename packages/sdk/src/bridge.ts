/**
 * Publishing bridge (CMP-002): one game build, many places. When a Joyloop game runs outside Joyloop, the SDK sends
 * its lifecycle events to a bridge instead of the Joyloop host.
 *
 * - 'postmessage': a small documented contract for any portal or app that frames the game. The game posts
 *   { protocol: 'joyloop-bridge/1', event, data } to its parent, and accepts { protocol: 'joyloop-bridge/1', command }
 *   with command 'pause' | 'resume' | 'mute' | 'unmute' back.
 * - 'local': no parent at all (a download, a kiosk, an app web view). Saves go to localStorage.
 * - A custom object: set window.__JOYLOOP_BRIDGE__ = { event(name, data) { ... } } before the game loads to call another
 *   portal's own SDK. Using another portal's SDK means accepting its terms; that is the developer's (and owner's) call.
 */
import type { GameEventType } from './protocol';

export const BRIDGE_PROTOCOL = 'joyloop-bridge/1';
export type BridgeEvent = 'ready' | 'gameplayStart' | 'gameplayStop' | 'score' | 'levelComplete' | 'gameOver' | 'error';
export type BridgeCommand = 'pause' | 'resume' | 'mute' | 'unmute';

export interface PortalBridge {
  readonly name: string;
  event(name: BridgeEvent, data: Record<string, unknown>): void;
  /** Persistent storage for saves, if the bridge has any. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { keys(): string[] };
  /** Commands from the portal: pause, resume, mute, unmute. */
  listen?(fn: (c: BridgeCommand) => void): void;
}

/** Joyloop protocol event to bridge events. Pause and resume map to gameplay stop and start, as portals expect. */
export function toBridgeEvents(type: GameEventType, payload: Record<string, unknown>): [BridgeEvent, Record<string, unknown>][] {
  switch (type) {
    case 'GAME_READY': return [['ready', { capabilities: payload.capabilities }]];
    case 'GAME_START': case 'GAME_RESUME': return [['gameplayStart', {}]];
    case 'GAME_PAUSE': return [['gameplayStop', {}]];
    case 'GAME_SCORE_UPDATE': return [['score', { score: payload.score }]];
    case 'GAME_LEVEL_COMPLETE': return [['levelComplete', { level: payload.level, score: payload.score }]];
    case 'GAME_OVER': return [['gameplayStop', {}], ['gameOver', { score: payload.score, durationMs: payload.durationMs }]];
    case 'GAME_ERROR': return [['error', { code: payload.code, message: payload.message, fatal: payload.fatal }]];
    default: return []; // saves, moves, requests and the rest are Joyloop-only
  }
}

function prefixedStorage(win: Window, prefix: string): PortalBridge['storage'] {
  try {
    const ls = win.localStorage;
    ls.getItem('__probe');
    return {
      getItem: (k) => ls.getItem(prefix + k),
      setItem: (k, v) => ls.setItem(prefix + k, v),
      removeItem: (k) => ls.removeItem(prefix + k),
      keys: () => Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter((k): k is string => !!k && k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
    };
  } catch { return undefined; }
}

export function postMessageBridge(win: Window, targetOrigin: string, gameId: string): PortalBridge {
  return {
    name: 'postmessage',
    event: (event, data) => win.parent.postMessage({ protocol: BRIDGE_PROTOCOL, event, data }, targetOrigin),
    storage: prefixedStorage(win, `joyloop:${gameId}:`),
    listen(fn) {
      win.addEventListener('message', (e: MessageEvent) => {
        if (e.source !== win.parent || (targetOrigin !== '*' && e.origin !== targetOrigin)) return;
        const c = (e.data as { protocol?: string; command?: string } | null);
        if (c?.protocol === BRIDGE_PROTOCOL && ['pause', 'resume', 'mute', 'unmute'].includes(c.command ?? '')) fn(c.command as BridgeCommand);
      });
    },
  };
}

/**
 * PRF-006: inside a React Native WebView (react-native-webview), events go to the app through
 * window.ReactNativeWebView.postMessage as JSON strings, and the app sends commands with postMessage/injectJavaScript.
 */
export function reactNativeBridge(win: Window, gameId: string): PortalBridge {
  const rn = (win as Window & { ReactNativeWebView?: { postMessage(s: string): void } }).ReactNativeWebView!;
  return {
    name: 'react-native',
    event: (event, data) => rn.postMessage(JSON.stringify({ protocol: BRIDGE_PROTOCOL, event, data })),
    storage: prefixedStorage(win, `joyloop:${gameId}:`),
    listen(fn) {
      const on = (e: Event) => {
        let d: unknown = (e as MessageEvent).data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
        const c = d as { protocol?: string; command?: string } | null;
        if (c?.protocol === BRIDGE_PROTOCOL && ['pause', 'resume', 'mute', 'unmute'].includes(c.command ?? '')) fn(c.command as BridgeCommand);
      };
      win.addEventListener('message', on);
      win.document?.addEventListener?.('message', on); // Android WebView delivers to document
    },
  };
}

export function localBridge(win: Window, gameId: string): PortalBridge {
  return { name: 'local', event: () => undefined, storage: prefixedStorage(win, `joyloop:${gameId}:`) };
}

/**
 * Pick a bridge: window.__JOYLOOP_BRIDGE__ (set by `node scripts/export.mjs`, or a custom object), else ?bridge= in
 * the URL. Inside Joyloop neither is set, so the normal host protocol is used.
 */
export function selectBridge(win: Window): PortalBridge | null {
  const w = win as Window & { __JOYLOOP_BRIDGE__?: unknown; __JOYLOOP_GAME__?: string };
  const params = new URLSearchParams(win.location.search);
  const choice = w.__JOYLOOP_BRIDGE__ ?? params.get('bridge');
  const gameId = String(w.__JOYLOOP_GAME__ ?? (win.location.pathname.split('/').filter(Boolean)[0] ?? 'game'));
  if (choice && typeof choice === 'object' && typeof (choice as PortalBridge).event === 'function') {
    const c = choice as Partial<PortalBridge> & Pick<PortalBridge, 'event'>;
    return { name: c.name ?? 'custom', event: c.event.bind(c), storage: c.storage ?? prefixedStorage(win, `joyloop:${gameId}:`), listen: c.listen?.bind(c) };
  }
  const inApp = !!(win as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
  if (choice === 'react-native' || (choice && inApp && win.parent === win)) return inApp ? reactNativeBridge(win, gameId) : localBridge(win, gameId);
  if (choice === 'postmessage') return postMessageBridge(win, params.get('origin') ?? '*', gameId);
  if (choice === 'local') return localBridge(win, gameId);
  return null;
}
