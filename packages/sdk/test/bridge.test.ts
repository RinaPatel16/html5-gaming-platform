import { describe, expect, it } from 'vitest';
import { BRIDGE_PROTOCOL, selectBridge, toBridgeEvents } from '../src/bridge';
import { H5Game } from '../src/client';

// A minimal window: a parent that records posts, a message listener list and an in-memory localStorage.
function fakeWindow(search = '', extra: Record<string, unknown> = {}) {
  const posted: { msg: unknown; origin: string }[] = [];
  const listeners: ((e: MessageEvent) => void)[] = [];
  const store = new Map<string, string>();
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const parent = { postMessage: (msg: unknown, origin: string) => posted.push({ msg, origin }) };
  const win = { parent, location: { search, pathname: '/prism-breaker/index.html' }, addEventListener: (_: string, fn: (e: MessageEvent) => void) => listeners.push(fn), matchMedia: () => ({ matches: false }), localStorage, ...extra } as unknown as Window;
  const send = (data: unknown, origin = 'https://portal.example') => listeners.forEach((fn) => fn({ source: parent, origin, data } as unknown as MessageEvent));
  return { win, posted, send, store };
}

describe('CMP-002: publishing bridge', () => {
  it('maps Joyloop events to portal lifecycle events', () => {
    expect(toBridgeEvents('GAME_START', { mode: 'practice' })).toEqual([['gameplayStart', {}]]);
    expect(toBridgeEvents('GAME_OVER', { score: 7, durationMs: 900 })).toEqual([['gameplayStop', {}], ['gameOver', { score: 7, durationMs: 900 }]]);
    expect(toBridgeEvents('GAME_SAVE', { data: 1 })).toEqual([]);
  });

  it('is off inside Joyloop, and chosen by the export flag or ?bridge=', () => {
    expect(selectBridge(fakeWindow().win)).toBeNull();
    expect(selectBridge(fakeWindow('?bridge=local').win)?.name).toBe('local');
    expect(selectBridge(fakeWindow('', { __JOYLOOP_BRIDGE__: 'postmessage' }).win)?.name).toBe('postmessage');
    const calls: string[] = [];
    expect(selectBridge(fakeWindow('', { __JOYLOOP_BRIDGE__: { name: 'my-portal', event: (n: string) => calls.push(n) } }).win)?.name).toBe('my-portal');
  });

  it('a game on another portal: events go to the parent with the bridge protocol, commands come back, saves persist', async () => {
    const { win, posted, send, store } = fakeWindow('?bridge=postmessage&origin=https://portal.example');
    const sdk = new H5Game({ win });
    expect(sdk.embedded).toBe(false);
    const seen: string[] = [];
    sdk.on('pause', () => seen.push('pause')).on('resume', () => seen.push('resume')).on('settings', (p) => seen.push(`muted:${p.muted}`));
    sdk.ready(['pause', 'score']); sdk.start(); sdk.score(12); sdk.gameOver({ score: 40, durationMs: 5000 });
    expect(posted.map((p) => (p.msg as { event: string }).event)).toEqual(['ready', 'gameplayStart', 'score', 'gameplayStop', 'gameOver']);
    expect(posted.every((p) => p.origin === 'https://portal.example' && (p.msg as { protocol: string }).protocol === BRIDGE_PROTOCOL)).toBe(true);
    send({ protocol: BRIDGE_PROTOCOL, command: 'pause' });
    send({ protocol: BRIDGE_PROTOCOL, command: 'mute' });
    send({ protocol: BRIDGE_PROTOCOL, command: 'resume' }, 'https://evil.example'); // wrong origin: ignored
    send({ protocol: 'other', command: 'resume' });
    expect(seen).toEqual(['pause', 'muted:true']);
    await sdk.data.set('level', { n: 3 });
    expect(store.get('joyloop:prism-breaker:level')).toBe('{"n":3}');
    expect(await new H5Game({ win }).data.get('level')).toEqual({ n: 3 });
    expect(await sdk.data.list()).toEqual(['level']);
  });
});

describe('SOC-010: phone controller input', () => {
  it('HOST_INPUT is validated and becomes a key press inside the game', async () => {
    const { validateHostMessage, PROTOCOL, PROTOCOL_VERSION } = await import('../src/protocol');
    const m = (payload: unknown) => ({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_INPUT', payload });
    expect(validateHostMessage(m({ button: 'left', pressed: true })).ok).toBe(true);
    expect(validateHostMessage(m({ button: 'jump', pressed: true })).ok).toBe(false);
    expect(validateHostMessage(m({ button: 'a', pressed: 'yes' })).ok).toBe(false);
  });
});

describe('PRF-006: React Native WebView bridge', () => {
  it('an exported game inside a React Native WebView reports to the app and takes its commands', () => {
    const sent: string[] = [];
    const listeners: ((e: MessageEvent) => void)[] = [];
    const win = { location: { search: '', pathname: '/g/index.html' }, addEventListener: (_: string, fn: (e: MessageEvent) => void) => listeners.push(fn), matchMedia: () => ({ matches: false }),
      ReactNativeWebView: { postMessage: (s: string) => sent.push(s) }, __JOYLOOP_BRIDGE__: 'local' } as unknown as Window;
    (win as unknown as { parent: Window }).parent = win; // top level in the WebView
    const sdk = new H5Game({ win });
    expect(sdk.bridge?.name).toBe('react-native');
    const seen: string[] = [];
    sdk.on('pause', () => seen.push('pause'));
    sdk.start();
    expect(JSON.parse(sent[0]!)).toEqual({ protocol: BRIDGE_PROTOCOL, event: 'gameplayStart', data: {} });
    listeners.forEach((fn) => fn({ data: JSON.stringify({ protocol: BRIDGE_PROTOCOL, command: 'pause' }) } as MessageEvent));
    expect(seen).toEqual(['pause']);
  });
});
