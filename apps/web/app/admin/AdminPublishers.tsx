'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Pub { id: string; slug: string; name: string; website: string; description: string; status: string; status_reason: string | null; username: string; keys: number; games: number }

/** Publisher verification (MKT-006): verify, suspend or reinstate, each with a reason in the audit log. */
export function AdminPublishers({ isAdmin }: { isAdmin: boolean }) {
  const [items, setItems] = useState<Pub[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api<{ items: Pub[] }>('/admin/publishers').then((r) => setItems(r.items)).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (p: Pub, action: 'verify' | 'suspend' | 'reinstate') => {
    const reason = prompt(`Reason to ${action} ${p.name} (recorded in the audit log):`)?.trim();
    if (!reason) return;
    try { await api(`/admin/publishers/${p.id}/${action}`, { method: 'POST', body: { reason } }); setMsg(`${p.name}: done.`); await load(); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <section className="card stack" data-testid="admin-publishers"><h2>Publishers</h2>
      {msg && <p className="small" role="status">{msg}</p>}
      {items.length === 0 ? <p className="muted">No publishers yet.</p> : (
        <table className="table"><thead><tr><th>Publisher</th><th>Owner</th><th>Status</th><th>Keys</th><th>Games</th><th /></tr></thead>
          <tbody>{items.map((p) => <tr key={p.id}><td><strong>{p.name}</strong> <a href={p.website} rel="noopener nofollow" target="_blank" className="small">{p.website}</a><div className="small muted">{p.description}</div></td><td>{p.username}</td><td>{p.status}{p.status_reason ? ` (${p.status_reason})` : ''}</td><td>{p.keys}</td><td>{p.games}</td>
            <td className="row">{isAdmin && p.status === 'pending' && <button className="btn small" onClick={() => void act(p, 'verify')}>Verify</button>}
              {isAdmin && p.status !== 'suspended' && <button className="btn ghost small" onClick={() => void act(p, 'suspend')}>Suspend</button>}
              {isAdmin && p.status === 'suspended' && <button className="btn ghost small" onClick={() => void act(p, 'reinstate')}>Reinstate</button>}</td></tr>)}</tbody></table>
      )}
    </section>
  );
}
