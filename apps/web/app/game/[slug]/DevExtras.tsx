'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Quality { score: number | null; enough: boolean; minimums: { loads: number; finishedRuns: number; ratings: number }; parts: { loadSuccess: number | null; finishRate: number | null; likeShare: number | null }; method: string }
/** Public quality score (DEV-017): shown only with enough data, with every part and how it is worked out. */
export function QualityScore({ slug }: { slug: string }) {
  const [q, setQ] = useState<Quality | null>(null);
  useEffect(() => { void api<Quality>(`/games/${slug}/quality`).then(setQ).catch(() => undefined); }, [slug]);
  if (!q) return null;
  return (
    <section className="card" aria-labelledby="qs-h" data-testid="quality-score">
      <h2 id="qs-h">Player experience</h2>
      {q.score === null ? <p className="small muted">Not enough plays yet for a score (needs {q.minimums.loads} loads, {q.minimums.finishedRuns} finished runs and {q.minimums.ratings} ratings in 30 days).</p> : (
        <>
          <p><strong style={{ fontSize: '1.6rem' }}>{q.score}</strong> / 100</p>
          <ul className="small"><li>Loads that worked: {q.parts.loadSuccess}%</li><li>Runs played to the end: {q.parts.finishRate}%</li><li>Thumbs up: {q.parts.likeShare}%</li></ul>
        </>
      )}
      <p className="small muted">{q.method}</p>
    </section>
  );
}

interface Log { id: string; title: string; body: string; created_at: string; author: string | null }
/** Devlogs from the game's developer (DEV-012), with a report button. */
export function Devlogs({ slug }: { slug: string }) {
  const [items, setItems] = useState<Log[] | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { void api<{ items: Log[] }>(`/games/${slug}/devlogs`).then((r) => setItems(r.items)).catch(() => setItems([])); }, [slug]);
  if (!items?.length) return null;
  return (
    <section className="card" id="devlog" aria-labelledby="dl-h">
      <h2 id="dl-h">Devlog</h2>
      {msg && <p className="notice" role="status">{msg}</p>}
      {items.map((d) => (
        <article key={d.id} className="stack">
          <h3>{d.title}</h3>
          <p className="small muted">{d.created_at.slice(0, 10)}{d.author ? ` · ${d.author}` : ''}</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{d.body}</p>
          <button className="btn ghost small" onClick={async () => { try { await api(`/devlogs/${d.id}/report`, { method: 'POST', body: { reason: 'other' } }); setMsg('Thanks, a moderator will look at it.'); } catch (e) { setMsg((e as Error).message); } }}>Report this post</button>
        </article>
      ))}
    </section>
  );
}
