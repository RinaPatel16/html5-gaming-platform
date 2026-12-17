'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Entry { rank: number; name: string; points: number; games: number; isMe: boolean }
interface Resp { period: string; label: string; rules: { version: string; description: string; versions: string[] }; entries: Entry[]; me: Entry | null; totalPlayers: number }

/** Cross-game rankings (SCR-008): normalised per-game placings summed, with versioned rules shown to players. */
export function Rankings() {
  const [period, setPeriod] = useState<'month' | 'season'>(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('period') === 'season' ? 'season' : 'month'));
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { setData(null); api<Resp>(`/rankings?period=${period}&limit=50`).then((d) => { setData(d); setError(false); }).catch(() => setError(true)); }, [period]);
  return (
    <>
      <h1>Cross-game rankings</h1>
      <div className="tabs" role="tablist">
        {([['month', 'This month'], ['season', 'This season']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>{l}</button>)}
      </div>
      {error && <p className="error-text">Rankings are unavailable right now.</p>}
      {!data && !error && <div className="skeleton" style={{ height: 160 }} />}
      {data && (
        <>
          <p className="muted">{data.label} · {data.totalPlayers} ranked players</p>
          {data.entries.length === 0 ? <p className="muted">No ranked players yet.</p> : (
            <table className="table">
              <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Games</th><th scope="col" style={{ textAlign: 'right' }}>Points</th></tr></thead>
              <tbody>
                {data.entries.map((e) => <tr key={`${e.rank}-${e.name}`} className={e.isMe ? 'me' : ''}><td>{e.rank}</td><td>{e.name}{e.isMe && ' (you)'}</td><td>{e.games}</td><td style={{ textAlign: 'right' }}>{e.points}</td></tr>)}
                {data.me && !data.entries.some((e) => e.isMe) && <tr className="me"><td>{data.me.rank}</td><td>{data.me.name} (you)</td><td>{data.me.games}</td><td style={{ textAlign: 'right' }}>{data.me.points}</td></tr>}
              </tbody>
            </table>
          )}
          <section className="card" aria-labelledby="rules-h" style={{ marginTop: 12 }}>
            <h2 id="rules-h">How points work (rules {data.rules.version})</h2>
            <p className="small">{data.rules.description}</p>
            <p className="small muted">Rule versions are never changed after they're published; a change means a new version, announced here.</p>
          </section>
        </>
      )}
    </>
  );
}
