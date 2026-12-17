'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { id: string; kind: 'trivia' | 'fact'; publish_on: string | null; body: string; choices: string[] | null; answer: number | null; source: string | null; status: string; author: string | null; reviewer: string | null; seeded: boolean }

/** Game of the Day pins (INN-018) and daily trivia/facts with two-person review (DIS-028). */
export function AdminDaily() {
  const [items, setItems] = useState<Item[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pin, setPin] = useState({ day: new Date().toISOString().slice(0, 10), game: '', note: '' });
  const [draft, setDraft] = useState({ kind: 'fact' as 'fact' | 'trivia', publishOn: '', body: '', choices: '', answer: 0, explanation: '', source: '' });
  const load = useCallback(async () => setItems((await api<{ items: Item[] }>('/admin/editorial')).items), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  const needReason = () => { if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return false; } return true; };
  return (
    <section className="card" aria-labelledby="ad-daily-h">
      <h2 id="ad-daily-h">Game of the Day and daily trivia</h2>
      <div className="field"><label htmlFor="ad-daily-reason">Reason (audit log)</label><input id="ad-daily-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <h3>Pin a Game of the Day</h3>
      <div className="row">
        <label className="small">Day <input type="date" value={pin.day} onChange={(e) => setPin({ ...pin, day: e.target.value })} /></label>
        <label className="small">Game slug <input value={pin.game} onChange={(e) => setPin({ ...pin, game: e.target.value.trim() })} /></label>
        <label className="small">Note <input value={pin.note} maxLength={200} onChange={(e) => setPin({ ...pin, note: e.target.value })} /></label>
        <button className="btn small" onClick={() => needReason() && void run(() => api(`/admin/game-of-the-day/${pin.day}`, { method: 'PUT', body: { game: pin.game, note: pin.note || undefined, reason } }), 'Pinned.')}>Pin</button>
        <button className="btn ghost small" onClick={() => needReason() && void run(() => api(`/admin/game-of-the-day/${pin.day}`, { method: 'DELETE', body: { reason } }), 'Back to the daily rotation.')}>Unpin</button>
      </div>
      <h3>New daily item</h3>
      <p className="muted small">Drafts are hidden until a different staff member approves them. Only state things you can source.</p>
      <div className="row">
        <label className="small">Kind <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as 'fact' | 'trivia' })}><option value="fact">Fact</option><option value="trivia">Trivia</option></select></label>
        <label className="small">Day (empty = evergreen) <input type="date" value={draft.publishOn} onChange={(e) => setDraft({ ...draft, publishOn: e.target.value })} /></label>
      </div>
      <div className="field"><label htmlFor="ad-daily-body">{draft.kind === 'trivia' ? 'Question' : 'Fact'}</label><textarea id="ad-daily-body" maxLength={400} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></div>
      {draft.kind === 'trivia' && (
        <div className="row">
          <label className="small">Choices (one per line) <textarea value={draft.choices} onChange={(e) => setDraft({ ...draft, choices: e.target.value })} /></label>
          <label className="small">Right choice (1–4) <input type="number" min={1} max={4} value={draft.answer + 1} onChange={(e) => setDraft({ ...draft, answer: Number(e.target.value) - 1 })} /></label>
          <label className="small">Explanation <input value={draft.explanation} maxLength={400} onChange={(e) => setDraft({ ...draft, explanation: e.target.value })} /></label>
        </div>
      )}
      <div className="field"><label htmlFor="ad-daily-source">Source</label><input id="ad-daily-source" value={draft.source} maxLength={200} onChange={(e) => setDraft({ ...draft, source: e.target.value })} /></div>
      <button className="btn small" onClick={() => void run(() => api('/admin/editorial', { method: 'POST', body: {
        kind: draft.kind, publishOn: draft.publishOn || null, body: draft.body, source: draft.source,
        ...(draft.kind === 'trivia' ? { choices: draft.choices.split('\n').map((c) => c.trim()).filter(Boolean), answer: draft.answer, explanation: draft.explanation || undefined } : {}),
      } }), 'Draft saved. Ask another staff member to review it.')}>Save draft</button>
      <h3>Items</h3>
      <ul className="list">{items.slice(0, 40).map((i) => (
        <li key={i.id} className="card" style={{ marginBottom: 8 }}>
          <p className="small muted">{i.kind} · {i.publish_on ?? 'evergreen'} · {i.status}{i.author ? ` · by ${i.author}` : i.seeded ? ' · built in' : ''}{i.reviewer ? ` · reviewed by ${i.reviewer}` : ''}</p>
          <p>{i.body}</p>
          {i.choices && <p className="small">{i.choices.map((c, k) => (k === i.answer ? `✔ ${c}` : c)).join(' · ')}</p>}
          {i.status === 'draft' && (
            <div className="row">
              <button className="btn small" onClick={() => needReason() && void run(() => api(`/admin/editorial/${i.id}/review`, { method: 'POST', body: { decision: 'approve', reason } }), 'Approved.')}>Approve</button>
              <button className="btn ghost small" onClick={() => needReason() && void run(() => api(`/admin/editorial/${i.id}/review`, { method: 'POST', body: { decision: 'reject', reason } }), 'Rejected.')}>Reject</button>
            </div>
          )}
        </li>))}</ul>
    </section>
  );
}
