import { describe, expect, it } from 'vitest';
import { validateGameMessage, validateHostMessage, TokenBucket, PROTOCOL, PROTOCOL_VERSION } from '../src/protocol';
import { HostBridge } from '../src/host';

const msg = (type: string, payload: unknown, seq = 0, nonce = 'n1') => ({ protocol: PROTOCOL, v: PROTOCOL_VERSION, nonce, seq, type, payload });

describe('protocol validation', () => {
  it('accepts every valid event type', () => {
    const cases: [string, unknown][] = [
      ['GAME_LOADING', { progress: 0.5 }], ['GAME_READY', { capabilities: ['pause', 'score'] }], ['GAME_START', { mode: 'ranked' }],
      ['GAME_PAUSE', {}], ['GAME_RESUME', {}], ['GAME_SCORE_UPDATE', { score: 10 }], ['GAME_LEVEL_COMPLETE', { level: 1, score: 5 }],
      ['GAME_OVER', { score: 10, durationMs: 1000, replay: { a: 1 }, assisted: false }], ['GAME_SAVE', { data: { lvl: 2 } }],
      ['GAME_ERROR', { code: 'E1', message: 'x' }], ['ACHIEVEMENT_UNLOCKED', { id: 'a' }], ['AD_STARTED', { placement: 'p' }],
      ['AD_COMPLETED', { placement: 'p' }], ['AD_FAILED', { placement: 'p', reason: 'r' }],
    ];
    for (const [t, p] of cases) expect(validateGameMessage(msg(t, p)), t).toMatchObject({ ok: true });
  });
  it('rejects bad envelopes and payloads', () => {
    expect(validateGameMessage(null).ok).toBe(false);
    expect(validateGameMessage({ ...msg('GAME_START', { mode: 'ranked' }), protocol: 'x' }).ok).toBe(false);
    expect(validateGameMessage({ ...msg('GAME_START', { mode: 'ranked' }), v: 2 }).ok).toBe(false);
    expect(validateGameMessage(msg('NOPE', {})).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_SCORE_UPDATE', { score: -1 })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_SCORE_UPDATE', { score: 1.5 })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_READY', { capabilities: ['root-access'] })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_SAVE', { data: 'x'.repeat(20000) })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_OVER', { score: 1, durationMs: 1, assisted: 'yes' })).ok).toBe(false);
  });
});

describe('TokenBucket', () => {
  it('limits bursts and refills', () => {
    let t = 0;
    const b = new TokenBucket(2, 1, () => t);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    t = 1000;
    expect(b.take()).toBe(true);
  });
});

describe('HostBridge', () => {
  const fakeWin = () => ({ addEventListener() {}, removeEventListener() {} }) as unknown as Window;
  const frame = { postMessage() {} } as unknown as Window;
  const setup = () => {
    const events: string[] = [];
    const bridge = new HostBridge({ frame: () => frame, gamesOrigin: 'https://games.test', onEvent: (m) => events.push(m.type), win: fakeWin() });
    bridge.send('HOST_INIT', { sessionNonce: 'n1', mode: 'ranked', seed: 1, muted: false, reducedMotion: false, locale: 'en' });
    return { bridge, events };
  };
  it('accepts valid messages from the frame and games origin', () => {
    const { bridge, events } = setup();
    expect(bridge.receive(msg('GAME_READY', { capabilities: [] }, 0), 'https://games.test', frame)).toBe(true);
    expect(events).toEqual(['GAME_READY']);
  });
  it('ignores other windows and rejects wrong origin, nonce and replayed seq', () => {
    const { bridge, events } = setup();
    const other = {} as Window;
    expect(bridge.receive(msg('GAME_START', { mode: 'ranked' }), 'https://games.test', other)).toBe(false);
    expect(bridge.receive(msg('GAME_START', { mode: 'ranked' }), 'https://evil.test', frame)).toBe(false);
    expect(bridge.receive(msg('GAME_START', { mode: 'ranked' }, 0, 'old'), 'https://games.test', frame)).toBe(false);
    expect(bridge.receive(msg('GAME_START', { mode: 'ranked' }, 3), 'https://games.test', frame)).toBe(true);
    expect(bridge.receive(msg('GAME_SCORE_UPDATE', { score: 1 }, 3), 'https://games.test', frame)).toBe(false);
    expect(events).toEqual(['GAME_START']);
    expect(bridge.rejected.count).toBe(3);
  });
  it('rate-limits floods', () => {
    const { bridge } = setup();
    let accepted = 0;
    for (let i = 0; i < 500; i++) if (bridge.receive(msg('GAME_SCORE_UPDATE', { score: i }, i), 'https://games.test', frame)) accepted++;
    expect(accepted).toBeLessThanOrEqual(121);
  });
});

describe('server reveal messages (SCR-013)', () => {
  it('validates GAME_REVEAL requests', () => {
    expect(validateGameMessage(msg('GAME_REVEAL', { requestId: 1, variant: 'sprout', action: 'flip', index: 3 })).ok).toBe(true);
    expect(validateGameMessage(msg('GAME_REVEAL', { requestId: 2, variant: 'sprout', action: 'peek' })).ok).toBe(true);
    expect(validateGameMessage(msg('GAME_REVEAL', { requestId: 1, variant: 'sprout', action: 'flip' })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_REVEAL', { requestId: 1, variant: 'sprout', action: 'all' })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_REVEAL', { requestId: -1, variant: 'sprout', action: 'peek' })).ok).toBe(false);
  });
  it('validates HOST_REVEAL replies', () => {
    const host = (payload: unknown) => validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_REVEAL', payload });
    expect(host({ requestId: 1, ok: true, faces: [{ index: 3, face: 7 }] }).ok).toBe(true);
    expect(host({ requestId: 1, ok: false, faces: [], error: 'x' }).ok).toBe(true);
    expect(host({ requestId: 1, ok: true, faces: [{ index: -1, face: 7 }] }).ok).toBe(false);
    expect(host({ requestId: 1, ok: 'yes', faces: [] }).ok).toBe(false);
  });
});

describe('live room messages (SOC-002)', () => {
  it('validates GAME_MOVE and HOST_ROOM', () => {
    expect(validateGameMessage(msg('GAME_MOVE', { move: 3 })).ok).toBe(true);
    expect(validateGameMessage(msg('GAME_MOVE', { move: -1 })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_MOVE', { move: 2.5 })).ok).toBe(false);
    const host = (payload: unknown) => validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_ROOM', payload });
    const ok = { seat: 0, names: ['A', 'B'], connected: [true, false], moves: [3, 3, 4], turn: 1, status: 'playing', winner: null, spectators: 0 };
    expect(host(ok).ok).toBe(true);
    expect(host({ ...ok, seat: -1, status: 'over', winner: -1 }).ok).toBe(true);
    expect(host({ ...ok, seat: 2 }).ok).toBe(false);
    expect(host({ ...ok, names: ['<script>'.repeat(10)] }).ok).toBe(false);
    expect(host({ ...ok, status: 'won' }).ok).toBe(false);
    expect(host({ ...ok, moves: [1, 'x'] }).ok).toBe(false);
  });
});

describe('ghost replays (SOC-011)', () => {
  it('accepts a small named ghost in HOST_INIT and rejects bad ones', () => {
    const init = (ghost: unknown) => validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_INIT', payload: { sessionNonce: 'n', mode: 'challenge', seed: 1, muted: false, reducedMotion: false, locale: 'en', ghost } });
    expect(init({ name: 'Ada', replay: { turns: [[3, 'U']], ticks: 10 } }).ok).toBe(true);
    expect(init({ name: '', replay: {} }).ok).toBe(false);
    expect(init({ name: 'Ada', replay: { big: 'x'.repeat(60_000) } }).ok).toBe(false);
  });
});

describe('screenshots (SOC-016)', () => {
  it('accepts an image data URL bigger than ordinary messages, and nothing else', () => {
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(200_000);
    expect(validateGameMessage(msg('GAME_SCREENSHOT', { requestId: 1, dataUrl: big })).ok).toBe(true);
    expect(validateGameMessage(msg('GAME_SCREENSHOT', { requestId: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' })).ok).toBe(true);
    expect(validateGameMessage(msg('GAME_SCREENSHOT', { requestId: 1, dataUrl: 'data:text/html;base64,PGh0bWw+' })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_SCREENSHOT', { requestId: 1, dataUrl: 'https://evil.example/x.png' })).ok).toBe(false);
    expect(validateGameMessage(msg('GAME_SCREENSHOT', { requestId: 1, dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(1_700_000) })).ok).toBe(false);
    // Other messages keep the small cap.
    expect(validateGameMessage(msg('GAME_SAVE', { data: 'x'.repeat(70_000) })).ok).toBe(false);
    expect(validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_SCREENSHOT', payload: { requestId: 3 } }).ok).toBe(true);
    expect(validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_SCREENSHOT', payload: { requestId: -1 } }).ok).toBe(false);
  });
});

describe('level deep links (PLY-028)', () => {
  const init = (extra: object) => ({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_INIT', payload: { sessionNonce: 'n', mode: 'practice', seed: 1, muted: false, reducedMotion: false, locale: 'en', ...extra } });
  it('accepts a whole start level from 1 to 1000 and rejects anything else', () => {
    expect(validateHostMessage(init({ startLevel: 3 })).ok).toBe(true);
    expect(validateHostMessage(init({})).ok).toBe(true);
    for (const bad of [0, -1, 1.5, 1001, '3']) expect(validateHostMessage(init({ startLevel: bad })).ok).toBe(false);
  });
  it('carries a player creation as bounded data (STU-011, STU-013)', () => {
    const c = { id: 'c1', kind: 'level', title: 'Zigzag', author: 'Sam', config: { rows: ['11111111'] } };
    expect(validateHostMessage(init({ creation: c })).ok).toBe(true);
    expect(validateHostMessage(init({ creation: { ...c, kind: 'script' } })).ok).toBe(false);
    expect(validateHostMessage(init({ creation: { ...c, config: 'x'.repeat(20_000) } })).ok).toBe(false);
    expect(validateHostMessage(init({ creation: { ...c, title: '' } })).ok).toBe(false);
  });
  it('carries a partner reskin of two colours and a short label only (CMP-004)', () => {
    const skin = { primary: '#ff6600', accent: '#0066ff', label: 'Acme' };
    expect(validateHostMessage(init({ skin })).ok).toBe(true);
    expect(validateHostMessage(init({ skin: { ...skin, primary: 'red' } })).ok).toBe(false);
    expect(validateHostMessage(init({ skin: { ...skin, accent: 'url(javascript:x)' } })).ok).toBe(false);
    expect(validateHostMessage(init({ skin: { ...skin, label: 'x'.repeat(30) } })).ok).toBe(false);
  });
});

describe('platform services (DEV-007, DEV-009, DEV-010)', () => {
  it('accepts identity, data and room-result requests within limits, and rejects the rest', () => {
    const ok = (p: unknown) => validateGameMessage(msg('GAME_REQUEST', p)).ok;
    expect(ok({ requestId: 1, op: 'identity' })).toBe(true);
    expect(ok({ requestId: 2, op: 'data.list' })).toBe(true);
    expect(ok({ requestId: 3, op: 'data.get', key: 'progress' })).toBe(true);
    expect(ok({ requestId: 4, op: 'data.set', key: 'progress.v2', value: { level: 3 } })).toBe(true);
    expect(ok({ requestId: 5, op: 'data.delete', key: 'a_b-c' })).toBe(true);
    expect(ok({ requestId: 6, op: 'room.result', value: -1 })).toBe(true);
    expect(ok({ requestId: 7, op: 'room.result', value: 2 })).toBe(false);
    expect(ok({ requestId: 8, op: 'data.get' })).toBe(false);
    expect(ok({ requestId: 9, op: 'data.get', key: '../etc' })).toBe(false);
    expect(ok({ requestId: 10, op: 'data.set', key: 'k' })).toBe(false);
    expect(ok({ requestId: 11, op: 'data.set', key: 'k', value: 'x'.repeat(5000) })).toBe(false);
    expect(ok({ requestId: 12, op: 'tokens.steal' })).toBe(false);
    expect(validateGameMessage(msg('GAME_READY', { capabilities: ['identity', 'data', 'multiplayer'] })).ok).toBe(true);
    const host = (p: unknown) => validateHostMessage({ protocol: PROTOCOL, v: PROTOCOL_VERSION, type: 'HOST_RESPONSE', payload: p }).ok;
    expect(host({ requestId: 1, ok: true, result: { token: 't' } })).toBe(true);
    expect(host({ requestId: 1, ok: false, error: 'quota' })).toBe(true);
    expect(host({ requestId: -1, ok: true })).toBe(false);
    expect(host({ requestId: 1, ok: 'yes' })).toBe(false);
  });
});
