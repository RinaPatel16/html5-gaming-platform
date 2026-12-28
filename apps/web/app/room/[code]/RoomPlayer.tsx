'use client';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HostBridge } from '@h5/sdk/host';
import type { GameMessage, RoomState } from '@h5/sdk/protocol';
import { SITE_URL } from '@/lib/config';
import { api, ensureUser, apiBase } from '@/lib/client-api';
import { readPrefs } from '@/components/PrefsMenu';

interface Room extends RoomState { code: string; game: string; kind: string; rematch: number[]; gamesPlayed: number }
type Game = { title: string; entryUrl: string; gamesOrigin: string; relay: boolean };

/**
 * Live room host (SOC-002, SOC-008, SOC-009). The game runs in the usual sandboxed frame; this page relays its moves
 * to the server and the server's state back to it. Updates arrive over Server-Sent Events, which reconnect by
 * themselves; the full state is resent on every reconnect, so nothing is lost.
 */
export function RoomPlayer({ code, games: preloaded }: { code: string; games: Record<string, Game> }) {
  const [games, setGames] = useState(preloaded);
  const [room, setRoom] = useState<Room | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [rtt, setRtt] = useState<number | null>(null);
  const [oppGoneAt, setOppGoneAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const frameRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<HostBridge | null>(null);
  const roomRef = useRef<Room | null>(null);
  const readyRef = useRef(false);
  const game = room ? games[room.game] : undefined;
  // A developer game's room: fetch its details (relay room, the players report the result).
  useEffect(() => {
    if (!room || games[room.game]) return;
    void api<{ title: string; entryUrl: string; gamesOrigin: string; build?: { buildId: string | null } | null }>(`/games/${room.game}`)
      .then((g) => setGames((m) => ({ ...m, [room.game]: { title: g.title, entryUrl: g.entryUrl, gamesOrigin: g.gamesOrigin, relay: true } })))
      .catch((e) => setErr((e as Error).message));
  }, [room, games]);

  const push = useCallback((r: Room) => {
    if (!readyRef.current) return;
    const { seat, names, connected, moves, turn, status, winner, reason, spectators } = r;
    bridgeRef.current?.send('HOST_ROOM', { seat, names, connected, moves, turn, status, winner, ...(reason ? { reason } : {}), spectators });
  }, []);

  // Join (or watch), then follow the live stream.
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;
    (async () => {
      try {
        await ensureUser();
        await api(`/rooms/${code}/join`, { method: 'POST' });
        if (cancelled) return;
        es = new EventSource(`${apiBase()}/api/v1/rooms/${code}/events`, { withCredentials: true });
        es.addEventListener('room', (e) => { const r = JSON.parse((e as MessageEvent).data) as Room; roomRef.current = r; setRoom(r); setOnline(true); push(r); });
        es.onerror = () => setOnline(false); // the browser retries on its own
      } catch (e) { setErr((e as Error).message); }
    })();
    return () => { cancelled = true; es?.close(); };
  }, [code, push]);

  // Latency indicator: a small request every 10 seconds.
  useEffect(() => {
    const ping = async () => { const t = performance.now(); try { await api(`/rooms/${code}/ping`, { method: 'POST' }); setRtt(Math.round(performance.now() - t)); } catch { setRtt(null); } };
    void ping();
    const i = setInterval(() => { void ping(); setNow(Date.now()); }, 10_000);
    return () => clearInterval(i);
  }, [code]);

  // Track how long the opponent has been away, for the "claim the win" option.
  useEffect(() => {
    if (!room || room.seat < 0 || room.status !== 'playing') { setOppGoneAt(null); return; }
    const away = !room.connected[1 - room.seat] && room.names.length === 2;
    setOppGoneAt((t) => (away ? t ?? Date.now() : null));
  }, [room]);

  const onEvent = useCallback((m: GameMessage) => {
    if (m.type === 'GAME_READY') { readyRef.current = true; if (roomRef.current) push(roomRef.current); }
    if (m.type === 'GAME_MOVE') {
      const r = roomRef.current;
      if (!r) return;
      api(`/rooms/${code}/move`, { method: 'POST', body: { move: (m.payload as { move: number }).move, n: r.moves.length } })
        .catch((e) => { setErr((e as Error).message); push(r); }); // put the game back in step with the server
    }
    if (m.type === 'GAME_REQUEST') {
      const p = m.payload as { requestId: number; op: string; value?: unknown };
      const reply = (ok: boolean, result?: unknown, error?: string) => bridgeRef.current?.send('HOST_RESPONSE', { requestId: p.requestId, ok, ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}) });
      if (p.op !== 'room.result') { reply(false, undefined, 'Only room results are available in a live room'); return; }
      api(`/rooms/${code}/report`, { method: 'POST', body: { winner: p.value } }).then(() => reply(true, true)).catch((e) => reply(false, undefined, (e as Error).message));
    }
  }, [code, push]);

  // A layout effect, so the bridge exists before the frame can load: an ordinary effect can run later than the frame's
  // load event on a busy device, HOST_INIT is then never sent, and the board stays empty.
  useLayoutEffect(() => {
    if (!game) return;
    bridgeRef.current = new HostBridge({ frame: () => frameRef.current?.contentWindow ?? null, gamesOrigin: game.gamesOrigin, onEvent });
    return () => { bridgeRef.current?.destroy(); bridgeRef.current = null; };
  }, [game, onEvent]);

  function onLoad() {
    const prefs = readPrefs();
    bridgeRef.current?.send('HOST_INIT', { sessionNonce: `room-${code}-${Date.now()}`, mode: 'room', seed: 0, muted: prefs.muted, reducedMotion: prefs.reducedMotion || prefs.lite, locale: 'en' });
  }
  const act = (path: string) => api(`/rooms/${code}/${path}`, { method: 'POST' }).catch((e) => setErr((e as Error).message));

  if (err && !room) return <div className="stack"><h1>Room {code}</h1><p className="error-text" role="alert">{err}</p><Link href="/games">Back to games</Link></div>;
  if (!room || !game) return <div className="skeleton" style={{ height: 400 }} aria-label="Loading room" />;
  const link = `${SITE_URL}/room/${code}`;
  const me = room.seat;
  const opp = me >= 0 ? 1 - me : -1;
  const status = room.status === 'waiting' ? 'Waiting for someone to join'
    : room.status === 'over' ? (room.winner === -1 ? 'Draw' : me < 0 ? `${room.names[room.winner!]} won` : room.winner === me ? 'You won' : `${room.names[opp]} won`) + (room.reason === 'left' ? ' (the other player left)' : room.reason === 'disconnected' ? ' (the other player lost connection)' : room.reason === 'disputed' ? ' (the players reported different results)' : room.reason === 'move-limit' ? ' (move limit reached)' : '')
    : me < 0 ? `${room.names[room.turn]} to play` : room.turn === me ? 'Your turn' : `${room.names[opp]}'s turn`;
  const canClaim = oppGoneAt !== null && now - oppGoneAt >= 60_000;
  const quality = rtt === null ? 'unknown' : rtt < 150 ? 'good' : rtt < 400 ? 'fair' : 'poor';

  return (
    <div className="game-layout">
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>{room.kind === 'quick' ? 'Quick match' : 'Private room'} · {game.title}</p>
        <h1 style={{ margin: 0 }}>Room {code}</h1>
        <p role="status" aria-live="polite" style={{ margin: 0 }}><b>{status}</b></p>
        <div className="player">
          <iframe ref={frameRef} title={`${game.title} game`} src={`${game.entryUrl}?host=${encodeURIComponent(typeof window !== 'undefined' ? location.origin : '')}`} onLoad={onLoad}
            sandbox="allow-scripts allow-same-origin allow-pointer-lock" allow="fullscreen; autoplay; gamepad; picture-in-picture" referrerPolicy="no-referrer" />
        </div>
        {err && <p className="error-text" role="alert">{err}</p>}
      </div>
      <aside className="stack">
        <section className="card" aria-labelledby="rp-h">
          <h2 id="rp-h">Players</h2>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {[0, 1].map((s) => (
              <li key={s}>{room.names[s] ? <>{room.connected[s] ? '🟢' : '🟠'} {room.names[s]}{s === me ? ' (you)' : ''}{!room.connected[s] && <span className="small muted"> reconnecting…</span>}</> : <span className="muted">Waiting for a player…</span>}</li>
            ))}
          </ul>
          <p className="small muted">{room.spectators} watching · connection {online ? quality : 'lost, reconnecting…'}{rtt !== null && online ? ` (${rtt} ms)` : ''}</p>
        </section>
        {room.status === 'waiting' && room.kind === 'private' && (
          <section className="card stack">
            <p>Share this code or link with the person you want to play:</p>
            <p style={{ fontSize: 28, letterSpacing: 4, margin: 0 }} data-testid="room-code"><b>{code}</b></p>
            <button className="btn ghost small" onClick={() => void navigator.clipboard?.writeText(link)}>Copy link</button>
          </section>
        )}
        {me >= 0 && (
          <div className="row">
            {room.status === 'over' && room.names.length === 2 && room.reason !== 'closed' && (
              room.rematch.includes(me) ? <span className="small">Waiting for {room.names[opp]} to accept the rematch…</span>
                : <button className="btn small" onClick={() => void act('rematch')}>{room.rematch.length ? 'Accept rematch' : 'Rematch'}</button>)}
            {canClaim && <button className="btn small" onClick={() => void act('claim')}>Claim the win</button>}
            {room.status !== 'over' && <button className="btn ghost small" onClick={() => void act('leave')}>{room.status === 'playing' ? 'Resign and leave' : 'Close room'}</button>}
          </div>
        )}
        {oppGoneAt !== null && !canClaim && <p className="small muted">{room.names[opp]} lost connection. If they don&apos;t return within a minute, you can claim the win.</p>}
        <p className="small"><Link href={`/game/${room.game}`}>More about {game.title}</Link></p>
      </aside>
    </div>
  );
}
