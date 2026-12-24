'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Provider { id: string; name: string; fixture: boolean; lastRun: { started_at: string; created: number; updated: number; unchanged: number; duplicates: number; invalid: number; error: string | null } | null; health: { ok: boolean; checked_at: string } | null; games: Record<string, number> }
interface Licence { id: string; title: string; owner: string; territories: string[]; blockedTerritories: string[]; startsAt: string | null; expiresAt: string | null; state: string; games: string[]; adsAllowed: boolean; contractRef: string | null }
interface Report { byStatus: Record<string, number>; issues: Record<string, number> }

/** Provider catalogue and licence records (PRV-003..PRV-007, LIC-002, ADM-011). Admin only; every action needs a reason. */
export function AdminProviders() {
  const [enabled, setEnabled] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [licences, setLicences] = useState<Licence[]>([]);
  const [report, setReport] = useState<{ id: string; r: Report } | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ title: '', owner: '', territories: 'WORLD', expiresAt: '', provenance: '', contractRef: '' });
  const [attach, setAttach] = useState({ game: '', licenceId: '' });
  const load = useCallback(async () => {
    const p = await api<{ enabled: boolean; items: Provider[] }>('/admin/providers');
    setEnabled(p.enabled); setProviders(p.items);
    setLicences((await api<{ items: Licence[] }>('/admin/licences')).items);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  return (
    <section className="card" aria-labelledby="ap-h">
      <h2 id="ap-h">Providers and licences</h2>
      <p className="muted small">Provider catalogue is {enabled ? 'on' : 'off'} (feature flag provider-catalogue). Imported games stay drafts; publishing needs a current licence. Games whose launch link fails twice are quarantined automatically.</p>
      <div className="field"><label htmlFor="ap-reason">Reason (audit log)</label><input id="ap-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <h3>Providers</h3>
      {providers.length === 0 ? <p className="muted small">No providers registered. Real providers are added after an agreement is signed.</p> : (
        <table className="table"><thead><tr><th>Provider</th><th>Games</th><th>Last sync</th><th>Health</th><th /></tr></thead>
          <tbody>{providers.map((p) => (
            <tr key={p.id}>
              <td>{p.name}{p.fixture ? ' (test data)' : ''}</td>
              <td>{Object.entries(p.games).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}</td>
              <td>{p.lastRun ? `${new Date(p.lastRun.started_at).toLocaleString()}: ${p.lastRun.created} new, ${p.lastRun.updated} changed, ${p.lastRun.unchanged} same, ${p.lastRun.duplicates} duplicates, ${p.lastRun.invalid} invalid${p.lastRun.error ? `, failed: ${p.lastRun.error}` : ''}` : 'never'}</td>
              <td>{p.health ? (p.health.ok ? 'OK' : 'Failing') : 'not checked'}</td>
              <td className="row">
                <button className="btn ghost small" onClick={() => void run(() => api(`/admin/providers/${p.id}/sync`, { method: 'POST', body: { reason } }), 'Sync finished.')}>Sync now</button>
                <button className="btn ghost small" onClick={() => void run(() => api(`/admin/providers/${p.id}/health`, { method: 'POST', body: { reason } }), 'Health check finished.')}>Check health</button>
                <button className="btn ghost small" onClick={() => void api<Report>(`/admin/providers/${p.id}/report`).then((r) => setReport({ id: p.id, r }))}>Quality report</button>
              </td>
            </tr>))}</tbody></table>
      )}
      {report && <p className="small">Quality report for {report.id}: {Object.entries(report.r.byStatus).map(([k, v]) => `${v} ${k}`).join(', ') || 'no games'}. Missing description {report.r.issues.noDescription}, no categories {report.r.issues.noCategories}, no licence {report.r.issues.noLicence}, broken launch {report.r.issues.launchBroken}, broken thumbnail {report.r.issues.thumbBroken}, publisher ads {report.r.issues.providerAds}.</p>}
      <h3>Licences</h3>
      <table className="table"><thead><tr><th>Licence</th><th>Where</th><th>Ends</th><th>State</th><th>Games</th></tr></thead>
        <tbody>{licences.map((l) => (
          <tr key={l.id}><td>{l.title} ({l.owner}){l.contractRef ? ` · ${l.contractRef}` : ''}</td><td>{l.territories.join(', ')}{l.blockedTerritories.length ? ` except ${l.blockedTerritories.join(', ')}` : ''}</td><td>{l.expiresAt ?? 'no end date'}</td><td>{l.state}</td><td>{l.games.length}</td></tr>))}</tbody></table>
      <details><summary>Record a licence</summary>
        <div className="row">
          <label className="small">Title <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label className="small">Owner <input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} /></label>
          <label className="small">Territories (WORLD or codes like IN, GB) <input value={form.territories} onChange={(e) => setForm({ ...form, territories: e.target.value })} /></label>
          <label className="small">Ends <input type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} /></label>
          <label className="small">Where the rights come from <input value={form.provenance} onChange={(e) => setForm({ ...form, provenance: e.target.value })} /></label>
          <label className="small">Contract reference <input value={form.contractRef} onChange={(e) => setForm({ ...form, contractRef: e.target.value })} /></label>
        </div>
        <button className="btn small" onClick={() => void run(() => api('/admin/licences', { method: 'POST', body: {
          title: form.title, owner: form.owner, source: 'provider', commercialUse: true, redistribution: false, modification: false, adsAllowed: false, offlineCache: false,
          territories: form.territories.split(/[\s,]+/).map((t) => t.trim().toUpperCase()).filter(Boolean), expiresAt: form.expiresAt || null, provenance: form.provenance, contractRef: form.contractRef || null, reason,
        } }), 'Licence recorded.')}>Save licence</button>
      </details>
      <details><summary>Attach a licence to a game</summary>
        <div className="row">
          <label className="small">Game slug <input value={attach.game} onChange={(e) => setAttach({ ...attach, game: e.target.value.trim() })} /></label>
          <label className="small">Licence <select value={attach.licenceId} onChange={(e) => setAttach({ ...attach, licenceId: e.target.value })}><option value="">Choose…</option>{licences.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select></label>
          <button className="btn small" onClick={() => void run(() => api(`/admin/games/${attach.game}/licence`, { method: 'PUT', body: { licenceId: attach.licenceId, reason } }), 'Licence attached.')}>Attach</button>
          <button className="btn ghost small" onClick={() => void run(() => api(`/admin/games/${attach.game}/restore`, { method: 'POST', body: { reason } }), 'Game restored from quarantine.')}>Restore from quarantine</button>
        </div>
      </details>
    </section>
  );
}
