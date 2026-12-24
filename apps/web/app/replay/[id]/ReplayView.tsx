'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Rep { id: string; game: { slug: string; title: string }; player: string; score: number; durationMs: number | null; finishedAt: string; replay: unknown; public: boolean }

/** A replay page (INN-010): who, what, the checked score and the recorded input, with a link to play the same game. */
export function ReplayView({ id }: { id: string }) {
  const [r, setR] = useState<Rep | null | 'missing'>(null);
  useEffect(() => { api<Rep>(`/replays/${id}`).then(setR).catch(() => setR('missing')); }, [id]);
  if (r === null) return <p>Loading…</p>;
  if (r === 'missing') return <div className="card"><h1>Replay not found</h1><p>It may be private, or the run was removed.</p></div>;
  const size = JSON.stringify(r.replay).length;
  return (
    <div className="card stack" data-testid="replay-view">
      <h1>{r.game.title} replay</h1>
      <p><b>{r.player}</b> scored <b>{r.score}</b>{r.durationMs ? ` in ${Math.round(r.durationMs / 1000)} seconds` : ''} on {new Date(r.finishedAt).toLocaleDateString()}. ✓ The server replayed every move to check this score.</p>
      <p className="small muted">Recorded input: {size.toLocaleString()} bytes. {r.public ? 'Anyone with this link can see it.' : 'Only you can see this replay.'}</p>
      <p><Link className="btn" href={`/game/${r.game.slug}`}>Play {r.game.title}</Link></p>
    </div>
  );
}
