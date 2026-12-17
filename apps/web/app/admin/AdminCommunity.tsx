'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { kind: 'thread' | 'post' | 'review' | 'idea'; id: string; title: string; body: string; status: string; createdAt: string; author: string; authorUnder16: boolean; held: string[]; reports: { reason: string; note: string }[] }

/** Community moderation (ADM-010, SOC-013, GD-015, SOC-014): held and reported items, polls, idea status. Every action is audited with a reason. */
export function AdminCommunity({ isAdmin }: { isAdmin: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [poll, setPoll] = useState({ question: '', options: '', days: '7' });
  const load = useCallback(async () => setItems((await api<{ items: Item[] }>('/admin/community/queue')).items), []);
  useEffect(() => { void load(); }, [load]);
  async function run(fn: () => Promise<unknown>, ok: string) {
    if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log and, for removals, to the author.' }); return; }
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  const act = (i: Item, action: 'approve' | 'hide' | 'remove') => run(() => api(`/admin/community/${i.kind}/${i.id}/moderate`, { method: 'POST', body: { action, reason } }), `${action === 'approve' ? 'Approved' : action === 'hide' ? 'Hidden' : 'Removed'}.`);
  return (
    <section className="card" aria-labelledby="cm-h">
      <h2 id="cm-h">Community moderation ({items.length} waiting)</h2>
      <div className="field"><label htmlFor="cm-reason">Reason (audit log; removals tell the author this reason)</label><input id="cm-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {items.length === 0 ? <p className="muted small">Nothing waiting.</p> : (
        <ul className="list">{items.map((i) => (
          <li key={`${i.kind}-${i.id}`} className="card" style={{ marginBottom: 8 }}>
            <span className="badge">{i.kind}</span> <b>{i.title}</b> <span className="small muted">by {i.author}{i.authorUnder16 && ' (under 16)'} · {new Date(i.createdAt).toLocaleString()} · {i.status}</span>
            <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{i.body}</p>
            {i.held.length > 0 && <p className="small">Held for: {i.held.join(', ')}</p>}
            {i.reports.length > 0 && <p className="small">Reports: {i.reports.map((r) => r.reason === 'child-safety' ? 'CHILD SAFETY' : r.reason).join(', ')}{i.reports.some((r) => r.note) && ` (${i.reports.map((r) => r.note).filter(Boolean).join('; ')})`}</p>}
            <div className="row">
              <button className="btn small" onClick={() => void act(i, 'approve')}>Approve</button>
              <button className="btn ghost small" onClick={() => void act(i, 'hide')}>Hide</button>
              <button className="btn ghost small" onClick={() => void act(i, 'remove')}>Remove</button>
              {i.kind === 'idea' && ['planned', 'done', 'declined'].map((s) => <button key={s} className="btn ghost small" onClick={() => void run(() => api(`/admin/ideas/${i.id}`, { method: 'POST', body: { status: s, reason } }), `Idea marked ${s}.`)}>Mark {s}</button>)}
            </div>
          </li>))}</ul>
      )}
      {isAdmin && (
        <details><summary className="small"><b>New poll</b></summary>
          <div className="field"><label htmlFor="pl-q">Question</label><input id="pl-q" value={poll.question} onChange={(e) => setPoll({ ...poll, question: e.target.value })} /></div>
          <div className="field"><label htmlFor="pl-o">Options (one per line, 2 to 6)</label><textarea id="pl-o" rows={4} value={poll.options} onChange={(e) => setPoll({ ...poll, options: e.target.value })} /></div>
          <div className="field"><label htmlFor="pl-d">Open for days</label><input id="pl-d" type="number" min={1} max={60} value={poll.days} onChange={(e) => setPoll({ ...poll, days: e.target.value })} /></div>
          <button className="btn small" onClick={() => void run(() => api('/admin/polls', { method: 'POST', body: { question: poll.question, options: poll.options.split('\n').map((x) => x.trim()).filter(Boolean), closesAt: new Date(Date.now() + Number(poll.days) * 86400_000).toISOString(), reason } }), 'Poll created.')}>Create poll</button>
        </details>
      )}
    </section>
  );
}
