'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Row { id: string; game: { slug: string; title: string }; score: number; status: string; finishedAt: string; reason: string; appeal: { status: string; resolution: string | null } | null; canAppeal: boolean }

/** SCR-009: runs that did not count in the last 30 days, with a way to ask for a human review. */
export function UncountedScores() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api<{ scores: Row[] }>('/me/scores/uncounted').then((r) => setRows(r.scores)).catch(() => setRows([]));
  useEffect(() => { void load(); }, []);
  async function send(id: string) {
    try { await api(`/me/scores/${id}/appeal`, { method: 'POST', body: { message: text } }); setMsg('Thanks. A person will review this run and let you know.'); setWriting(null); setText(''); await load(); }
    catch (e) { setMsg((e as Error).message); }
  }
  return (
    <section className="card" id="scores" aria-labelledby="unc-h">
      <h2 id="unc-h">Scores that did not count</h2>
      {rows === null && <div className="skeleton" style={{ height: 60 }} />}
      {rows?.length === 0 && <p className="muted small">None in the last 30 days.</p>}
      {rows && rows.length > 0 && (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 10 }}>
          {rows.map((r) => (
            <li key={r.id}>
              <b>{r.game.title}</b>: {r.score} <span className="small muted">{new Date(r.finishedAt).toLocaleDateString()} · {r.status === 'removed' ? 'removed after review' : 'not confirmed'}</span>
              <div className="small">{r.reason}</div>
              {r.appeal && <div className="small">Review: <b>{r.appeal.status === 'open' ? 'waiting for a moderator' : r.appeal.status === 'reinstated' ? 'score reinstated' : 'decision kept'}</b>{r.appeal.resolution ? `: ${r.appeal.resolution}` : ''}</div>}
              {r.canAppeal && writing !== r.id && <button className="btn ghost small" onClick={() => { setWriting(r.id); setMsg(null); }}>Ask for a review</button>}
              {writing === r.id && (
                <form className="stack" style={{ gap: 6, marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); void send(r.id); }}>
                  <label htmlFor={`ap-${r.id}`} className="small">Tell us what happened (at least 10 characters)</label>
                  <textarea id={`ap-${r.id}`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
                  <div className="row"><button className="btn small" disabled={text.trim().length < 10}>Send for review</button><button type="button" className="btn secondary small" onClick={() => setWriting(null)}>Cancel</button></div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="small" role="status">{msg}</p>}
    </section>
  );
}
