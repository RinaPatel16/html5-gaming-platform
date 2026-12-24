'use client';
import { useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';
import { AdminConfig } from './AdminConfig';
import { AdminDiscovery } from './AdminDiscovery';
import { AdminIntegrity } from './AdminIntegrity';
import { AdminAnalytics } from './AdminAnalytics';
import { AdminSupport } from './AdminSupport';
import { AdminTools } from './AdminTools';
import { AdminUsers } from './AdminUsers';
import { AdminModeration } from './AdminModeration';
import { AdminLiveOps } from './AdminLiveOps';
import { AdminCommunity } from './AdminCommunity';
import { AdminMedia } from './AdminMedia';
import { AdminDaily } from './AdminDaily';
import { AdminProviders } from './AdminProviders';
import { AdminAds } from './AdminAds';
import { AdminPremium } from './AdminPremium';
import { AdminEconomy } from './AdminEconomy';
import { AdminDevelopers } from './AdminDevelopers';
import { AdminCreations } from './AdminCreations';
import { AdminMarketplace } from './AdminMarketplace';
import { AdminLanguages } from './AdminLanguages';
import { AdminPublishers } from './AdminPublishers';
import { AdminSites } from './AdminSites';
import { AdminEducators } from './AdminEducators';

interface Overview { players: number; guests: number; published_games: number; sessions_24h: number; finished_24h: number; rejected_24h: number; open_reports: number }
interface AdminGame { slug: string; title: string; status: string; featured: boolean; verification: string; languages?: string[] }
interface Report { id: string; slug: string; kind: string; message: string; created_at: string }
interface Flag { key: string; enabled: boolean; description: string }
interface Audit { id: number; action: string; target: string; actor: string | null; created_at: string; details: unknown }

interface Mail { id: string; to_addr: string; subject: string; body: string; status: string; created_at: string }

/** Minimal API-backed admin console (charter §26 slice). Every change requires a reason and is audited server-side. */
export function Admin() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [ov, setOv] = useState<Overview | null>(null);
  const [games, setGames] = useState<AdminGame[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [outbox, setOutbox] = useState<Mail[]>([]);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    try {
      const [o, g, r, f] = await Promise.all([api<Overview>('/admin/overview'), api<{ items: AdminGame[] }>('/admin/games?limit=100'), api<{ items: Report[] }>('/admin/reports'), api<{ items: Flag[] }>('/admin/flags')]);
      setOv(o); setGames(g.items); setReports(r.items); setFlags(f.items);
      api<{ items: Audit[] }>('/admin/audit?limit=20').then((a) => setAudit(a.items)).catch(() => setAudit([]));
      api<{ items: Mail[] }>('/admin/outbox?limit=20').then((m) => setOutbox(m.items)).catch(() => setOutbox([]));
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => { getMe().then((u) => { setMe(u); if (u && u.role !== 'player') void load(); }); }, []);

  async function act(fn: () => Promise<unknown>) { try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } }
  const reason = (what: string) => prompt(`Reason for ${what} (recorded in the audit log):`)?.trim();

  if (me === undefined) return <div className="skeleton" style={{ height: 200 }} />;
  if (!me || me.kind !== 'player' || me.role === 'player') return <div className="notice warn">Staff access only. <a href="/login">Sign in</a> with a staff account.</div>;
  return (
    <div className="stack">
      <h1>Admin</h1>
      {err && <p className="error-text" role="alert">{err}</p>}
      {ov && <div className="grid">{Object.entries(ov).map(([k, v]) => <div key={k} className="card"><div className="small muted">{k.replace(/_/g, ' ')}</div><div style={{ fontSize: 28, fontWeight: 900 }}>{v}</div></div>)}</div>}
      <section className="card"><h2>Games</h2>
        <table className="table"><thead><tr><th>Game</th><th>Status</th><th>Featured</th><th>Scores</th><th>Languages</th><th /></tr></thead>
          <tbody>{games.map((g) => (
            <tr key={g.slug}><td>{g.title}</td><td>{g.status}</td><td>{g.featured ? 'yes' : 'no'}</td><td>{g.verification}</td><td>{(g.languages ?? ['en']).join(', ')}</td>
              <td className="row">
                <button className="btn ghost small" onClick={() => { const r = reason('status change'); if (r) void act(() => api(`/admin/games/${g.slug}`, { method: 'PATCH', body: { status: g.status === 'published' ? 'hidden' : 'published', reason: r } })); }}>{g.status === 'published' ? 'Hide' : 'Publish'}</button>
                <button className="btn ghost small" onClick={() => { const r = reason('featured change'); if (r) void act(() => api(`/admin/games/${g.slug}`, { method: 'PATCH', body: { featured: !g.featured, reason: r } })); }}>{g.featured ? 'Unfeature' : 'Feature'}</button>
                <button className="btn ghost small" onClick={() => { const l = prompt('Languages the game itself is in (codes such as en, hi, ar), comma separated:', (g.languages ?? ['en']).join(', ')); if (!l) return; const r = reason('language change'); if (r) void act(() => api(`/admin/games/${g.slug}`, { method: 'PATCH', body: { languages: l.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean), reason: r } })); }}>Languages</button>
              </td></tr>))}</tbody></table>
      </section>
      <AdminLanguages />
      <AdminPublishers isAdmin={me.role === 'admin'} />
      {me.role === 'admin' && <AdminSites />}
      <AdminEducators />
      <AdminConfig isAdmin={me.role === 'admin'} onChange={() => void load()} />
      <AdminDiscovery isAdmin={me.role === 'admin'} />
      <AdminAnalytics isAdmin={me.role === 'admin'} />
      <AdminUsers isAdmin={me.role === 'admin'} meId={me.id} />
      <AdminModeration />
      <AdminCommunity isAdmin={me.role === 'admin'} />
      <AdminCreations />
      <AdminMedia />
      <AdminDaily />
      {me.role === 'admin' && <AdminProviders />}
      {me.role === 'admin' && <AdminAds />}
      {me.role === 'admin' && <AdminPremium />}
      {me.role === 'admin' && <AdminEconomy />}
      {me.role === 'admin' && <AdminDevelopers />}
      {me.role === 'admin' && <AdminMarketplace />}
      <AdminLiveOps isAdmin={me.role === 'admin'} />
      <AdminSupport />
      <AdminTools isAdmin={me.role === 'admin'} games={games} reports={reports} onChange={() => void load()} />
      {games.length > 0 && <AdminIntegrity isAdmin={me.role === 'admin'} games={games.map((g) => ({ slug: g.slug, title: g.title, variants: (g as { variants?: string[] }).variants }))} />}
      <section className="card"><h2>Open reports ({reports.length})</h2>
        {reports.length ? <table className="table"><tbody>{reports.map((r) => (
          <tr key={r.id}><td>{r.slug}</td><td>{r.kind}</td><td>{r.message}</td><td className="row">
            <button className="btn ghost small" onClick={() => act(() => api(`/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'resolved' } }))}>Resolve</button>
            <button className="btn ghost small" onClick={() => act(() => api(`/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'dismissed' } }))}>Dismiss</button></td></tr>))}</tbody></table> : <p className="muted">No open reports.</p>}
      </section>
      <section className="card"><h2>Feature flags</h2>
        <table className="table"><tbody>{flags.map((f) => (
          <tr key={f.key}><td><b>{f.key}</b><br /><span className="small muted">{f.description}</span></td><td>{f.enabled ? 'On' : 'Off'}</td>
            <td>{me.role === 'admin' && <button className="btn ghost small" onClick={() => { const r = reason(`turning ${f.key} ${f.enabled ? 'off' : 'on'}`); if (r) void act(() => api(`/admin/flags/${f.key}`, { method: 'PATCH', body: { enabled: !f.enabled, reason: r } })); }}>Toggle</button>}</td></tr>))}</tbody></table>
      </section>
      {me.role === 'admin' && <section className="card"><h2>Email outbox</h2>
        <p className="small muted">Every email the platform sends. Without SMTP settings, emails are only recorded here (local mode).</p>
        {outbox.length ? <table className="table"><tbody>{outbox.map((m) => <tr key={m.id}><td className="small">{new Date(m.created_at).toLocaleString()}</td><td>{m.to_addr}</td><td>{m.subject}</td><td>{m.status}</td>
          <td><details><summary>View</summary><pre className="small" style={{ whiteSpace: 'pre-wrap', maxWidth: 420 }}>{m.body}</pre></details></td></tr>)}</tbody></table> : <p className="muted">No emails yet.</p>}
      </section>}
      {audit.length > 0 && <section className="card"><h2>Audit log</h2><table className="table"><tbody>{audit.map((a) => <tr key={a.id}><td className="small">{new Date(a.created_at).toLocaleString()}</td><td>{a.actor ?? '–'}</td><td>{a.action}</td><td>{a.target}</td></tr>)}</tbody></table></section>}
    </div>
  );
}
