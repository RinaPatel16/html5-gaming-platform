'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { id: string; kind: 'level' | 'mini'; title: string; status: string; hold_reasons: string[]; author: string; reports: number; config: { rows?: string[]; template?: string; questions?: { q: string; answers: string[]; correct: number }[]; good?: string; bad?: string } }

/** Moderation of player creations (STU-011, STU-013): shared levels and mini games, and reported public ones. */
export function AdminCreations() {
  const [items, setItems] = useState<Item[]>([]);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const load = () => api<{ items: Item[] }>('/admin/creations').then((r) => setItems(r.items)).catch((e) => setMsg((e as Error).message));
  useEffect(() => { void load(); }, []);
  const act = async (id: string, action: 'approve' | 'reject' | 'hide') => {
    try { await api(`/admin/creations/${id}/${action}`, { method: 'POST', body: { reason: reason[id] ?? '' } }); setMsg(`Done: ${action}`); void load(); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <section className="card stack" aria-labelledby="adm-cr">
      <h2 id="adm-cr">Player creations ({items.length})</h2>
      {msg && <p className="small" role="status">{msg}</p>}
      {items.length === 0 ? <p className="muted">Nothing waiting.</p> : items.map((c) => (
        <article key={c.id} className="card stack" data-testid="creation-review">
          <strong>{c.title}</strong>
          <span className="small muted">{c.kind === 'level' ? 'Level' : `Mini game (${c.config.template})`} by {c.author} · {c.status}{c.reports ? ` · ${c.reports} reports` : ''}{c.hold_reasons.length ? ` · held: ${c.hold_reasons.join(', ')}` : ''}</span>
          {c.config.rows && <pre aria-label="Level layout" style={{ margin: 0 }}>{c.config.rows.join('\n')}</pre>}
          {c.config.questions && <ol className="small">{c.config.questions.map((q, i) => <li key={i}>{q.q} <span className="muted">({q.answers.map((a, j) => (j === q.correct ? `✓ ${a}` : a)).join(' / ')})</span></li>)}</ol>}
          {c.config.good && <p className="small">Catch {c.config.good}, avoid {c.config.bad}</p>}
          <div className="row">
            <label className="sr-only" htmlFor={`cr-r-${c.id}`}>Reason for {c.title}</label>
            <input id={`cr-r-${c.id}`} placeholder="Reason (shown to the author)" value={reason[c.id] ?? ''} onChange={(e) => setReason({ ...reason, [c.id]: e.target.value })} />
            <button className="btn small" onClick={() => void act(c.id, 'approve')}>Approve creation</button>
            <button className="btn ghost small" onClick={() => void act(c.id, 'reject')}>Reject creation</button>
            <button className="btn ghost small" onClick={() => void act(c.id, 'hide')}>Hide creation</button>
          </div>
        </article>
      ))}
    </section>
  );
}
