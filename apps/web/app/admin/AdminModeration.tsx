'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface R { id: string; reason: string; note: string; at: string; reported: { id: string; username: string; name: string | null }; openAgainst: number }

/** Player reports (SOC-021): child-safety first. Resolving notifies the reporter; suspensions are done in Players and staff. */
export function AdminModeration() {
  const [items, setItems] = useState<R[]>([]);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setItems((await api<{ items: R[] }>('/admin/player-reports')).items), []);
  useEffect(() => { void load(); }, [load]);
  async function resolve(id: string, outcome: 'actioned' | 'dismissed') {
    if (text.trim().length < 3) { setMsg({ ok: false, text: 'Write what you decided first (at least 3 characters).' }); return; }
    try { await api(`/admin/player-reports/${id}/resolve`, { method: 'POST', body: { outcome, resolution: text.trim() } }); setMsg({ ok: true, text: 'Report resolved: done.' }); await load(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  return (
    <section className="card" aria-labelledby="mod-h">
      <h2 id="mod-h">Player reports ({items.length} open)</h2>
      <div className="field"><label htmlFor="mod-res">Decision (audit log; the reporter is told only whether action was taken)</label><input id="mod-res" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {items.length === 0 ? <p className="muted small">No open player reports.</p> : (
        <table className="table"><thead><tr><th>Player</th><th>Reason</th><th>Details</th><th /></tr></thead>
          <tbody>{items.map((r) => (
            <tr key={r.id}><td>{r.reported.name ?? r.reported.username} <span className="small muted">@{r.reported.username} · {r.openAgainst} open</span></td>
              <td>{r.reason === 'child-safety' ? <b>child safety</b> : r.reason}</td><td className="small">{r.note || '–'}</td>
              <td className="row"><button className="btn small" onClick={() => void resolve(r.id, 'actioned')}>Action taken</button><button className="btn ghost small" onClick={() => void resolve(r.id, 'dismissed')}>Dismiss</button></td></tr>))}</tbody></table>
      )}
    </section>
  );
}
