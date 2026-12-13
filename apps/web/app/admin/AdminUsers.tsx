'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface U { id: string; role: string; username: string; displayName: string | null; email?: string; xp: number; createdAt: string; mfa: boolean; emailVerified: boolean; suspended: boolean; suspendedUntil: string | null; suspendReason: string | null }
interface Detail { user: U; stats: { sessions: number; lastPlayed: string | null; uncounted: number; activeSessions: number; supportTickets: number }; history: { action: string; reason: string | null; created_at: string; actor: string | null }[] }
interface Health { db: { latencyMs: number; sizeMb: number; migration: string }; process: { uptimeS: number; rssMb: number; node: string }; queues: Record<string, number>; play: Record<string, number> }

/** Users and staff (ADM-008): find players, suspend or restore them, change staff roles; plus a health summary. */
export function AdminUsers({ isAdmin, meId }: { isAdmin: boolean; meId: string }) {
  const [q, setQ] = useState('');
  const [onlySuspended, setOnlySuspended] = useState(false);
  const [users, setUsers] = useState<U[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('7');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [health, setHealth] = useState<Health | null>(null);

  async function search() {
    const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (onlySuspended) p.set('suspended', '1');
    setUsers((await api<{ items: U[] }>(`/admin/users?${p}`)).items);
  }
  const open = async (id: string) => setDetail(await api<Detail>(`/admin/users/${id}`));
  useEffect(() => { void search(); void api<Health>('/admin/health').then(setHealth).catch(() => {}); }, []);

  async function run(label: string, fn: (r: string) => Promise<unknown>) {
    if (!detail) return;
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: done.` }); await open(detail.user.id); await search(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  return (
    <>
      {health && (
        <section className="card" aria-labelledby="health-h">
          <h2 id="health-h">Health</h2>
          <dl className="grid small">
            <div><dt className="muted">Database</dt><dd>OK · {health.db.latencyMs} ms · {health.db.sizeMb} MB · {health.db.migration}</dd></div>
            <div><dt className="muted">API process</dt><dd>up {Math.round(health.process.uptimeS / 60)} min · {health.process.rssMb} MB · {health.process.node}</dd></div>
            <div><dt className="muted">Queues</dt><dd>{health.queues.openSupport} support · {health.queues.openReports} reports · {health.queues.openAppeals} appeals · {health.queues.emailFailed} failed emails</dd></div>
            <div><dt className="muted">Play (24 h)</dt><dd>{health.play.finished24h} finished · {health.play.rejected24h} not counted · {health.play.loadFailures48h} of {health.play.loads48h} loads failed (48 h)</dd></div>
          </dl>
        </section>
      )}
      <section className="card" aria-labelledby="users-h">
        <h2 id="users-h">Players and staff</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <label htmlFor="u-q" className="small">{isAdmin ? 'Username, name or email' : 'Username or name'}</label>
          <input id="u-q" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="small"><input type="checkbox" checked={onlySuspended} onChange={(e) => setOnlySuspended(e.target.checked)} /> Suspended only</label>
          <button className="btn small">Search</button>
        </form>
        <table className="table"><thead><tr><th>Player</th><th>Role</th><th>Status</th><th>Joined</th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}><td><button className="btn ghost small" onClick={() => void open(u.id)}>{u.displayName ?? u.username}</button> <span className="small muted">@{u.username}{u.email ? ` · ${u.email}` : ''}</span></td>
              <td>{u.role}</td><td>{u.suspended ? 'suspended' : 'active'}</td><td className="small">{new Date(u.createdAt).toLocaleDateString()}</td></tr>))}</tbody></table>
        {detail && (
          <div className="card stack" aria-label={`Account ${detail.user.username}`} style={{ gap: 8 }}>
            <h3>{detail.user.displayName ?? detail.user.username} <span className="small muted">@{detail.user.username} · {detail.user.role}</span></h3>
            <p className="small">{detail.user.xp} XP · {detail.stats.sessions} runs ({detail.stats.uncounted} not counted) · last played {detail.stats.lastPlayed ? new Date(detail.stats.lastPlayed).toLocaleDateString() : 'never'} · {detail.stats.supportTickets} support requests · two-step sign-in {detail.user.mfa ? 'on' : 'off'} · email {detail.user.emailVerified ? 'verified' : 'not verified'}</p>
            {detail.user.suspended && <p className="notice warn">Suspended{detail.user.suspendedUntil ? ` until ${new Date(detail.user.suspendedUntil).toLocaleString()}` : ' with no end date'}: {detail.user.suspendReason}</p>}
            {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
            {detail.user.id !== meId && <>
              <div className="field"><label htmlFor="u-reason">Reason (audit log; shown to the player when suspending)</label><input id="u-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
              <div className="row">
                {detail.user.suspended
                  ? <button className="btn small" onClick={() => void run('Restored', (r) => api(`/admin/users/${detail.user.id}/unsuspend`, { method: 'POST', body: { reason: r } }))}>Lift suspension</button>
                  : <>
                    <label htmlFor="u-days" className="small">Suspend for</label>
                    <select id="u-days" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="none">No end date</option></select>
                    <button className="btn secondary small" onClick={() => void run('Suspended', (r) => api(`/admin/users/${detail.user.id}/suspend`, { method: 'POST', body: { days: days === 'none' ? null : Number(days), reason: r } }))}>Suspend</button>
                  </>}
                {isAdmin && (['player', 'editor', 'admin'] as const).filter((x) => x !== detail.user.role).map((x) => (
                  <button key={x} className="btn ghost small" onClick={() => void run(`Role set to ${x}`, (r) => api(`/admin/users/${detail.user.id}/role`, { method: 'PUT', body: { role: x, reason: r } }))}>Make {x}</button>
                ))}
              </div>
            </>}
            {detail.history.length > 0 && <ul className="small">{detail.history.map((h, i) => <li key={i}>{new Date(h.created_at).toLocaleString()} · {h.action} by {h.actor ?? 'system'}{h.reason ? `: ${h.reason}` : ''}</li>)}</ul>}
          </div>
        )}
      </section>
    </>
  );
}
