'use client';
/**
 * SDK inspector (DEV-008): runs a developer's build in the same sandboxed frame the player uses and plays the host.
 * Every message is shown with its validation result; host commands, ads, identity, data and room results are simulated
 * locally, and score checks show what the platform would think of a run. Nothing is sent to the platform.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HostBridge, type InspectorEntry } from '@h5/sdk/host';
import { DATA_LIMITS, type GameMessage, type PayloadMap, type PlayMode } from '@h5/sdk/protocol';

interface Finding { level: 'ok' | 'warn' | 'fail'; text: string }

export function Inspector() {
  const [url, setUrl] = useState('');
  const [src, setSrc] = useState<string | null>(null);
  const [mode, setMode] = useState<PlayMode>('ranked');
  const [log, setLog] = useState<InspectorEntry[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [failRequests, setFailRequests] = useState(false);
  const [muted, setMuted] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<HostBridge | null>(null);
  const run = useRef({ started: false, startAt: 0, lastScore: 0, ready: false, caps: [] as string[], ads: new Set<string>(), data: new Map<string, unknown>(), failRequests: false });
  useEffect(() => { run.current.failRequests = failRequests; }, [failRequests]);
  const note = useCallback((f: Finding) => setFindings((x) => [...x, f]), []);
  const nonce = () => `inspector-${Math.random().toString(36).slice(2, 10)}`;

  const onEvent = useCallback((m: GameMessage) => {
    const st = run.current;
    const reply = (requestId: number, ok: boolean, result?: unknown, error?: string) => bridgeRef.current?.send('HOST_RESPONSE', { requestId, ok, ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}) });
    switch (m.type) {
      case 'GAME_READY':
        st.ready = true; st.caps = (m.payload as PayloadMap['GAME_READY']).capabilities;
        note({ level: 'ok', text: `Ready. Capabilities: ${st.caps.join(', ') || 'none'}` });
        if (!st.caps.includes('pause')) note({ level: 'warn', text: "No 'pause' capability: the platform can't pause your game when the tab is hidden or an ad plays." });
        break;
      case 'GAME_START':
        if (!st.ready) note({ level: 'fail', text: 'GAME_START before GAME_READY.' });
        st.started = true; st.startAt = performance.now(); st.lastScore = 0; break;
      case 'GAME_SCORE_UPDATE': {
        const s = (m.payload as PayloadMap['GAME_SCORE_UPDATE']).score;
        if (!st.started) note({ level: 'warn', text: 'Score update before GAME_START.' });
        if (s < st.lastScore) note({ level: 'warn', text: `Score went down (${st.lastScore} → ${s}). Fine if intended; leaderboards use the final score.` });
        st.lastScore = s; break;
      }
      case 'GAME_OVER': {
        const p = m.payload as PayloadMap['GAME_OVER'];
        if (!st.started) { note({ level: 'fail', text: 'GAME_OVER without GAME_START: the platform rejects this run.' }); break; }
        const wall = performance.now() - st.startAt;
        if (Math.abs(wall - p.durationMs) > Math.max(2000, wall * 0.2)) note({ level: 'warn', text: `durationMs (${p.durationMs}) is far from the real play time (${Math.round(wall)} ms). Runs like this are flagged.` });
        if (p.score !== st.lastScore && st.lastScore > 0) note({ level: 'warn', text: `Final score ${p.score} differs from the last score update ${st.lastScore}.` });
        if (p.durationMs < 1000) note({ level: 'warn', text: 'Runs shorter than 1 second are rejected.' });
        note({ level: 'ok', text: `Game over: ${p.score} points in ${Math.round(p.durationMs / 1000)} s. Developer games are not verified by replay, so scores show as personal bests, not ranked.` });
        st.started = false; break;
      }
      case 'AD_STARTED': st.ads.add((m.payload as PayloadMap['AD_STARTED']).placement); note({ level: 'ok', text: 'Ad started: your game should be paused and muted now.' }); break;
      case 'AD_COMPLETED': case 'AD_FAILED': {
        const pl = (m.payload as PayloadMap['AD_COMPLETED']).placement;
        if (!st.ads.delete(pl)) note({ level: 'fail', text: `${m.type} for '${pl}' without AD_STARTED.` });
        else note({ level: 'ok', text: `${m.type === 'AD_COMPLETED' ? 'Ad completed' : 'Ad failed'} (${pl}). Rewards come from the platform, never from the game.` });
        break;
      }
      case 'GAME_REQUEST': {
        const p = m.payload as PayloadMap['GAME_REQUEST'];
        const need = p.op === 'identity' ? 'identity' : p.op.startsWith('data.') ? 'data' : null;
        if (need && !st.caps.includes(need)) { note({ level: 'fail', text: `Request '${p.op}' without declaring the '${need}' capability: the platform refuses it.` }); reply(p.requestId, false, undefined, `Declare the '${need}' capability in ready() first`); break; }
        if (st.failRequests) { reply(p.requestId, false, undefined, 'Simulated failure'); note({ level: 'ok', text: `Answered '${p.op}' with a simulated failure.` }); break; }
        if (p.op === 'identity') reply(p.requestId, true, { token: 'jid1.inspector.not-a-real-token', playerId: 'p_inspector', name: 'Inspector Player', guest: false });
        else if (p.op === 'data.get') reply(p.requestId, true, st.data.get(p.key!) ?? null);
        else if (p.op === 'data.set') {
          const total = [...st.data.entries()].filter(([k]) => k !== p.key).reduce((a, [, v]) => a + JSON.stringify(v).length, 0) + JSON.stringify(p.value).length;
          if (!st.data.has(p.key!) && st.data.size >= DATA_LIMITS.maxKeys) reply(p.requestId, false, undefined, 'quota: too many keys');
          else if (total > DATA_LIMITS.maxTotalBytes) reply(p.requestId, false, undefined, 'quota: too much data');
          else { st.data.set(p.key!, p.value); reply(p.requestId, true, true); }
        } else if (p.op === 'data.delete') { st.data.delete(p.key!); reply(p.requestId, true, true); }
        else if (p.op === 'data.list') reply(p.requestId, true, [...st.data.keys()]);
        else reply(p.requestId, true, true);
        break;
      }
    }
  }, [note]);

  // A layout effect, so the bridge exists before the frame's load event sends HOST_INIT.
  useLayoutEffect(() => {
    if (!src) return;
    const origin = new URL(src).origin;
    const b = new HostBridge({ frame: () => frameRef.current?.contentWindow ?? null, gamesOrigin: origin, onEvent, onInspect: (e) => {
      setLog((l) => [...l.slice(-199), e]);
      if (!e.ok) note({ level: 'fail', text: `Rejected ${e.type}: ${e.error}` });
    } });
    bridgeRef.current = b;
    return () => b.destroy();
  }, [src, onEvent, note]);

  const init = () => {
    run.current = { ...run.current, started: false, ready: false, ads: new Set() };
    bridgeRef.current?.send('HOST_INIT', { sessionNonce: nonce(), mode, seed: Math.floor(Math.random() * 2 ** 31), muted, reducedMotion: false, locale: 'en' });
  };
  const load = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const u = new URL(url);
      if (!(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))) throw new Error('Use https:// or a localhost address');
      // A build on this site's own address would share its origin; the sandbox is only safe for other origins.
      if (u.origin === location.origin) throw new Error('Load your game from its own address, not from this site');
      setLog([]); setFindings([]); run.current.data = new Map();
      setSrc(`${u.href}${u.search ? '&' : '?'}host=${encodeURIComponent(location.origin)}`);
    } catch (err) { setFindings([{ level: 'fail', text: (err as Error).message }]); }
  };
  const send = (type: 'HOST_PAUSE' | 'HOST_RESUME') => bridgeRef.current?.send(type, {});

  return (
    <div className="stack">
      <h1>SDK inspector</h1>
      <p className="muted">Runs your game in the same sandboxed frame players use. Nothing here reaches the platform: identity, data and room results are simulated.</p>
      <form className="row" onSubmit={load}>
        <div className="field" style={{ flex: 1 }}><label htmlFor="ins-url">Game address</label><input id="ins-url" placeholder="http://localhost:8080/index.html" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
        <button className="btn">Load</button>
      </form>
      {src && (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: '1rem' }}>
          <div className="stack">
            <iframe ref={frameRef} title="Inspected game" src={src} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" onLoad={init} style={{ width: '100%', aspectRatio: '4 / 3', border: '1px solid var(--line, #ccc)' }} />
            <div className="row" style={{ flexWrap: 'wrap' }} aria-label="Host controls">
              <label className="field">Mode <select value={mode} onChange={(e) => setMode(e.target.value as PlayMode)}>{['ranked', 'practice', 'daily'].map((m) => <option key={m}>{m}</option>)}</select></label>
              <button className="btn small" onClick={init}>Send HOST_INIT</button>
              <button className="btn ghost small" onClick={() => send('HOST_PAUSE')}>Pause</button>
              <button className="btn ghost small" onClick={() => send('HOST_RESUME')}>Resume</button>
              <button className="btn ghost small" onClick={() => { setMuted(!muted); bridgeRef.current?.send('HOST_SETTINGS', { muted: !muted }); }}>{muted ? 'Unmute' : 'Mute'}</button>
              <button className="btn ghost small" onClick={() => bridgeRef.current?.send('HOST_RESTART', { mode, seed: Math.floor(Math.random() * 2 ** 31), sessionNonce: nonce() })}>Restart</button>
              <button className="btn ghost small" onClick={() => bridgeRef.current?.send('HOST_SCREENSHOT', { requestId: Date.now() % 1e9 })}>Ask for a screenshot</button>
              <button className="btn ghost small" onClick={() => bridgeRef.current?.send('HOST_ROOM', { seat: 0, names: ['You', 'Rival'], connected: [true, true], moves: [], turn: 0, status: 'playing', winner: null, spectators: 0 })}>Send a room state</button>
              <label className="row small"><input type="checkbox" checked={failRequests} onChange={(e) => setFailRequests(e.target.checked)} /> Make platform requests fail</label>
            </div>
          </div>
          <div className="stack">
            <section aria-labelledby="ins-f"><h2 id="ins-f">Checks</h2>
              {findings.length === 0 ? <p className="muted small">Waiting for your game…</p> : <ul className="small" data-testid="inspector-findings">{findings.map((f, i) => <li key={i} className={f.level === 'fail' ? 'error-text' : undefined}>{f.level === 'ok' ? '✓' : f.level === 'warn' ? '⚠' : '✗'} {f.text}</li>)}</ul>}
            </section>
            <section aria-labelledby="ins-l"><h2 id="ins-l">Messages</h2>
              <ol className="small" style={{ maxHeight: 320, overflow: 'auto', fontFamily: 'monospace' }} data-testid="inspector-log">
                {log.map((e, i) => <li key={i}>{e.direction === 'in' ? '← ' : '→ '}{e.type}{e.ok ? '' : ` ✗ ${e.error}`}{e.payload ? ` ${JSON.stringify(e.payload).slice(0, 120)}` : ''}</li>)}
              </ol>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
