'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Bug { steps: string; expected: string; actual: string; device: { browser?: string; os?: string; viewport?: string; lite?: boolean; online?: boolean; page?: string } }
interface Ticket { id: string; category: string; subject: string; gameTitle: string | null; bug: Bug | null; status: string; priority: string; player: string; guest: boolean; messages: number; updatedAt: string }
interface Msg { id: number; staff: boolean; author: string; body: string; createdAt: string }

/** Support queue (OPS-005): triage by priority, read structured bug reports, reply and set status. Staff writes are audited. */
export function AdminSupport() {
  const [status, setStatus] = useState<'open' | 'waiting' | 'resolved' | 'all'>('open');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [thread, setThread] = useState<Msg[]>([]);
  const [reply, setReply] = useState('');
  const [after, setAfter] = useState<'waiting' | 'resolved' | 'open'>('waiting');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ tickets: Ticket[]; counts: Record<string, number> }>(`/admin/support?status=${status}`);
    setTickets(r.tickets); setCounts(r.counts);
  }, [status]);
  useEffect(() => { void load(); }, [load]);
  async function show(id: string) {
    if (openId === id) { setOpenId(null); return; }
    setOpenId(id); setThread((await api<{ messages: Msg[] }>(`/support/tickets/${id}`)).messages);
  }
  async function run(label: string, fn: () => Promise<unknown>) {
    try { await fn(); setMsg({ ok: true, text: `${label}: done.` }); await load(); if (openId) setThread((await api<{ messages: Msg[] }>(`/support/tickets/${openId}`)).messages); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  return (
    <section className="card" aria-labelledby="sup-h">
      <h2 id="sup-h">Support requests</h2>
      <div className="row" role="group" aria-label="Status">
        {(['open', 'waiting', 'resolved', 'all'] as const).map((s) => (
          <button key={s} className={`chip${status === s ? ' active' : ''}`} aria-pressed={status === s} onClick={() => setStatus(s)}>
            {s === 'open' ? 'Needs reply' : s === 'waiting' ? 'Waiting on player' : s === 'resolved' ? 'Resolved' : 'All'}{s !== 'all' ? ` (${counts[s] ?? 0})` : ''}
          </button>
        ))}
      </div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {tickets.length === 0 ? <p className="muted small">Nothing here.</p> : (
        <table className="table"><thead><tr><th>Request</th><th>From</th><th>Priority</th><th>Updated</th></tr></thead>
          <tbody>{tickets.map((t) => (
            <tr key={t.id}><td>
              <button className="btn ghost small" aria-expanded={openId === t.id} onClick={() => void show(t.id)}>{t.subject}</button>
              <div className="small muted">{t.category}{t.gameTitle ? ` · ${t.gameTitle}` : ''} · {t.messages} message{t.messages === 1 ? '' : 's'}</div>
              {openId === t.id && (
                <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                  {t.bug && (
                    <dl className="small" aria-label="Bug report">
                      <dt>Steps</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{t.bug.steps}</dd>
                      {t.bug.expected && <><dt>Expected</dt><dd>{t.bug.expected}</dd></>}
                      <dt>Actual</dt><dd>{t.bug.actual}</dd>
                      <dt>Device</dt><dd>{[t.bug.device.os, t.bug.device.viewport, t.bug.device.lite ? 'Lite Mode' : null, t.bug.device.online === false ? 'offline' : null, t.bug.device.page].filter(Boolean).join(' · ')}<div className="muted">{t.bug.device.browser}</div></dd>
                    </dl>
                  )}
                  <ol className="stack" aria-label="Conversation" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 6 }}>
                    {thread.map((m) => <li key={m.id}><b>{m.staff ? 'Support' : t.player}</b> <span className="small muted">{new Date(m.createdAt).toLocaleString()}</span><div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div></li>)}
                  </ol>
                  <label htmlFor={`sr-${t.id}`} className="small">Reply to the player (they get a notification)</label>
                  <textarea id={`sr-${t.id}`} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
                  <div className="row">
                    <label className="small" htmlFor={`sa-${t.id}`}>Then mark as</label>
                    <select id={`sa-${t.id}`} value={after} onChange={(e) => setAfter(e.target.value as typeof after)}><option value="waiting">Waiting on player</option><option value="resolved">Resolved</option><option value="open">Still needs us</option></select>
                    <button className="btn small" disabled={!reply.trim()} onClick={() => void run('Reply sent', async () => { await api(`/admin/support/${t.id}/reply`, { method: 'POST', body: { body: reply, status: after } }); setReply(''); })}>Send reply</button>
                  </div>
                  <div className="row">
                    <label className="small" htmlFor={`sx-${t.id}`}>Reason for a status or priority change</label>
                    <input id={`sx-${t.id}`} value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button className="btn secondary small" disabled={reason.trim().length < 3} onClick={() => void run('Resolved', () => api(`/admin/support/${t.id}`, { method: 'PATCH', body: { status: 'resolved', reason } }))}>Resolve</button>
                    {(['high', 'normal', 'low'] as const).filter((p) => p !== t.priority).map((p) => (
                      <button key={p} className="btn ghost small" disabled={reason.trim().length < 3} onClick={() => void run(`Priority ${p}`, () => api(`/admin/support/${t.id}`, { method: 'PATCH', body: { priority: p, reason } }))}>Set {p}</button>
                    ))}
                  </div>
                </div>
              )}
            </td><td>{t.player}{t.guest ? <span className="small muted"> (guest)</span> : null}</td><td>{t.priority}</td><td className="small">{new Date(t.updatedAt).toLocaleString()}</td></tr>
          ))}</tbody></table>
      )}
    </section>
  );
}
