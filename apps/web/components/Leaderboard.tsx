'use client';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client-api';

interface Entry { rank: number; name: string; score: number; integrity: string; isMe: boolean }
interface Board { entries: Entry[]; me: Entry | null; totalPlayers: number; rules: string; game: { verification: string }; variant: string; variants: string[]; resetAt: string | null }
interface Snapshot { key: string; entries: { rank: number; name: string; score: number }[]; takenAt: string }
const cap = (v: string) => v[0]!.toUpperCase() + v.slice(1);
const snapshotLabel = (k: string) => k.startsWith('week-') ? `Week of ${k.slice(5)}` : `Before reset on ${k.slice(6, 16)}`;

export function Leaderboard({ slug, hasDaily, variants = ['standard'], defaultVariant = 'standard' }: { slug: string; hasDaily: boolean; variants?: string[]; defaultVariant?: string }) {
  const [variant, setVariant] = useState(defaultVariant);
  const [history, setHistory] = useState<Snapshot[] | null>(null);
  const periods = [...(hasDaily ? [['daily', 'Today'] as const] : []), ['weekly', 'This week'] as const, ['monthly', 'This month'] as const, ['season', 'Season'] as const, ['all', 'All time'] as const];
  const [scope, setScope] = useState<'global' | 'friends' | 'country' | 'region' | 'team'>('global');
  const [period, setPeriod] = useState<string>(periods[0]![0]);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api<Board>(`/leaderboards/${slug}?period=${period}&limit=20&variant=${encodeURIComponent(variant)}${scope !== 'global' && period !== 'daily' ? `&scope=${scope}` : ''}`).then((b) => { if (live) { setBoard(b); setError(null); } }).catch((e) => live && (setBoard(null), setError((e as ApiError).message ?? 'Leaderboard unavailable right now.')));
    load();
    const onScore = () => load();
    window.addEventListener('h5:score', onScore);
    return () => { live = false; window.removeEventListener('h5:score', onScore); };
  }, [slug, period, variant, scope]);
  const showHistory = () => api<{ snapshots: Snapshot[] }>(`/leaderboards/${slug}/history?variant=${encodeURIComponent(variant)}`).then((h) => setHistory(h.snapshots)).catch(() => setHistory([]));
  return (
    <section className="card" aria-labelledby="lb-title">
      <h2 id="lb-title">Leaderboard</h2>
      <div className="tabs" role="tablist">
        {periods.map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>{l}</button>)}
      </div>
      {variants.length > 1 && period !== 'daily' && (
        <div className="chips" role="group" aria-label="Variant" style={{ margin: '8px 0' }}>
          {variants.map((v) => <button key={v} className={`chip ${variant === v ? 'active' : ''}`} aria-pressed={variant === v} onClick={() => { setVariant(v); setHistory(null); }}>{cap(v)}</button>)}
        </div>
      )}
      {period !== 'daily' && (
        <div className="chips" role="group" aria-label="Who is on the board" style={{ margin: '8px 0' }}>
          {([['global', 'Everyone'], ['friends', 'Friends'], ['country', 'My country'], ['region', 'My region'], ['team', 'My team']] as const).map(([k, l]) => <button key={k} className={`chip ${scope === k ? 'active' : ''}`} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>)}
        </div>
      )}
      {error && <p className="error-text">{scope === 'global' ? 'Leaderboard unavailable right now.' : error}</p>}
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
      {board && <p className="small muted" style={{ marginTop: 10 }}>{board.rules} {board.game.verification === 'replay' ? 'Scores are verified by replaying your moves on our server.' : 'This game’s scores are plausibility-checked.'}{board.resetAt && ` This board was reset on ${new Date(board.resetAt).toLocaleDateString()}.`}</p>}
      {history === null
        ? <button className="btn ghost small" onClick={() => void showHistory()}>Past boards</button>
        : (
          <details open>
            <summary className="small"><b>Past boards</b></summary>
            {history.length === 0 ? <p className="small muted">No past boards yet.</p> : history.map((h) => (
              <div key={h.key} className="small" style={{ marginTop: 6 }}>
                <b>{snapshotLabel(h.key)}</b>: {h.entries.slice(0, 3).map((e) => `${e.rank}. ${e.name} (${e.score})`).join(' · ') || 'no entries'}
              </div>
            ))}
          </details>
        )}
    </section>
  );
}
