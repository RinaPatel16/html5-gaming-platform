'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Entry { rank: number; name: string; score: number; integrity: string; isMe: boolean }
interface Board { entries: Entry[]; me: Entry | null; totalPlayers: number; rules: string; game: { verification: string } }

export function Leaderboard({ slug, hasDaily }: { slug: string; hasDaily: boolean }) {
  const periods = [...(hasDaily ? [['daily', 'Today'] as const] : []), ['weekly', 'This week'] as const, ['all', 'All time'] as const];
  const [period, setPeriod] = useState<string>(periods[0]![0]);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => api<Board>(`/leaderboards/${slug}?period=${period}&limit=20`).then((b) => { if (live) { setBoard(b); setError(false); } }).catch(() => live && setError(true));
    load();
    const onScore = () => load();
    window.addEventListener('h5:score', onScore);
    return () => { live = false; window.removeEventListener('h5:score', onScore); };
  }, [slug, period]);
  return (
    <section className="card" aria-labelledby="lb-title">
      <h2 id="lb-title">Leaderboard</h2>
      <div className="tabs" role="tablist">
        {periods.map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>{l}</button>)}
      </div>
      {error && <p className="error-text">Leaderboard unavailable right now.</p>}
      {!board && !error && <div className="skeleton" style={{ height: 160 }} />}
      {board && board.entries.length === 0 && <p className="muted">No ranked scores yet. Be the first!</p>}
      {board && board.entries.length > 0 && (
        <table className="table">
          <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col" style={{ textAlign: 'right' }}>Score</th></tr></thead>
          <tbody>
            {board.entries.map((e) => (
              <tr key={e.rank + e.name} className={e.isMe ? 'me' : ''}>
                <td>{e.rank}</td><td>{e.name}{e.isMe && ' (you)'}</td>
                <td style={{ textAlign: 'right' }}>{e.score} {e.integrity === 'verified' && <span title="Verified by replay" aria-label="verified">✓</span>}</td>
              </tr>
            ))}
            {board.me && !board.entries.some((e) => e.isMe) && <tr className="me"><td>{board.me.rank}</td><td>{board.me.name} (you)</td><td style={{ textAlign: 'right' }}>{board.me.score}</td></tr>}
          </tbody>
        </table>
      )}
      {board && <p className="small muted" style={{ marginTop: 10 }}>{board.rules} {board.game.verification === 'replay' ? 'Scores are verified by replaying your moves on our server.' : 'This game’s scores are plausibility-checked.'}</p>}
    </section>
  );
}
