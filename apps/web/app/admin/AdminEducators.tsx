'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Ed { userId: string; username: string; school: string; roleTitle: string; status: string; statusReason: string | null; classrooms: number }
interface Sms { phone: string; body: string; created_at: string }

/** Educator verification (UX-010), with a reason, and the test SMS outbox (USR-011; not in production). */
export function AdminEducators() {
  const [items, setItems] = useState<Ed[]>([]);
  const [sms, setSms] = useState<Sms[] | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    void api<{ items: Ed[] }>('/admin/educators').then((r) => setItems(r.items)).catch(() => undefined);
    void api<{ items: Sms[] }>('/admin/sms-outbox').then((r) => setSms(r.items)).catch(() => setSms(null));
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (e: Ed, action: 'verify' | 'suspend') => {
    try { await api(`/admin/educators/${e.userId}/${action}`, { method: 'POST', body: { reason } }); setMsg(`${e.username}: done.`); setReason(''); load(); } catch (x) { setMsg((x as Error).message); }
  };
  return (
    <section className="card stack" data-testid="admin-educators"><h2>Educators</h2>
      {msg && <p className="small" role="status">{msg}</p>}
      <div className="field"><label htmlFor="ed-reason">Reason for educator decisions (recorded in the audit log)</label><input id="ed-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {items.length ? <table className="table"><thead><tr><th scope="col">Account</th><th scope="col">School</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Classes</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{items.map((e) => <tr key={e.userId}><td>{e.username}</td><td>{e.school}</td><td>{e.roleTitle}</td><td>{e.status}</td><td>{e.classrooms}</td>
          <td>{e.status !== 'verified' && <button className="btn small" onClick={() => act(e, 'verify')}>Verify {e.username}</button>}{e.status !== 'suspended' && <button className="btn ghost small" onClick={() => act(e, 'suspend')}>Suspend {e.username}</button>}</td></tr>)}</tbody></table>
        : <p className="muted">No applications.</p>}
      {sms && <><h3>Test text messages</h3><p className="small muted">Codes the test SMS provider would have sent. Not available in production.</p>
        <ul className="small" data-testid="sms-outbox">{sms.slice(0, 10).map((s, i) => <li key={i}>{new Date(s.created_at).toLocaleTimeString()} {s.phone}: {s.body}</li>)}</ul></>}
    </section>
  );
}
