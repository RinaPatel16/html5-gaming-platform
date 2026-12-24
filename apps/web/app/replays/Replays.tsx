'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';
import { SITE_URL } from '@/lib/config';

interface R { id: string; slug: string; title: string; score: number; mode: string; finishedAt: string; public: boolean }

/** INN-010 Replay Studio: your verified runs that have a replay. Share one as a link, or turn it into a race link. */
export function Replays() {
  const [items, setItems] = useState<R[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api<{ items: R[] }>('/me/replays').then((r) => setItems(r.items)).catch(() => setItems([])), []);
  useEffect(() => { void load(); }, [load]);
  const share = async (r: R, pub: boolean) => { await api(`/me/replays/${r.id}`, { method: 'PUT', body: { public: pub } }); setMsg(pub ? `Anyone with the link can now see your ${r.title} replay.` : 'Replay is private again.'); await load(); };
  const race = async (r: R) => {
    try { const c = await api<{ path: string }>('/challenges', { method: 'POST', body: { sessionId: r.id } }); const url = `${SITE_URL}${c.path}`; await navigator.clipboard?.writeText(url).catch(() => undefined); setMsg(`Race link copied: ${url}`); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="stack" data-testid="replay-studio">
      <h1>Replay studio</h1>
      <p>Runs the server checked move by move keep a replay. Replays are private until you share one.</p>
      {msg && <p className="notice" role="status">{msg}</p>}
      {items === null ? <p>Loading…</p> : items.length === 0 ? <p className="muted">No replays yet. Verified games (like Glowworm) keep one for each run.</p> : (
        <table className="table"><thead><tr><th scope="col">Game</th><th scope="col">Score</th><th scope="col">When</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{items.map((r) => <tr key={r.id}><td>{r.title}</td><td>{r.score}</td><td>{new Date(r.finishedAt).toLocaleString()}</td>
            <td className="row"><Link className="btn ghost small" href={`/replay/${r.id}`}>Open</Link>
              <button className="btn ghost small" onClick={() => share(r, !r.public)}>{r.public ? `Make ${r.title} replay private` : `Share ${r.title} replay`}</button>
              <button className="btn ghost small" onClick={() => race(r)}>Race link</button></td></tr>)}</tbody></table>
      )}
    </div>
  );
}
