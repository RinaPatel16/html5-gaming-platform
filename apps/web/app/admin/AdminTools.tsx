'use client';
import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '@/lib/config';
import { api } from '@/lib/client-api';

interface Game { slug: string; title: string; status: string; featured: boolean }
interface Report { id: string; slug: string; kind: string; message: string }
interface TrashItem { kind: 'collection' | 'banner'; id: string; title: string; deletedAt: string; deletedBy: string | null }
interface Version { version: number; value: Record<string, unknown>; reason: string; actor: string | null; rolledBackFrom: number | null; at: string; current: boolean }

const EXPORTS: [string, string, boolean][] = [['games', 'Games', false], ['reports', 'Game reports', false], ['support', 'Support requests', false], ['audit', 'Audit log', true], ['ledger', 'XP ledger', true]];

/** Admin tools (ADM-009): bulk changes, CSV exports, trash with restore, and settings history with rollback. */
export function AdminTools({ isAdmin, games, reports, onChange }: { isAdmin: boolean; games: Game[]; reports: Report[]; onChange: () => void }) {
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [bulk, setBulk] = useState('feature');
  const [pickedReports, setPickedReports] = useState<string[]>([]);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [key, setKey] = useState<'badges' | 'rewards'>('badges');
  const [history, setHistory] = useState<Version[]>([]);

  const load = useCallback(async () => {
    const [t, h] = await Promise.all([api<{ items: TrashItem[] }>('/admin/trash'), api<{ items: Version[] }>(`/admin/settings/${key}/history`)]);
    setTrash(t.items); setHistory(h.items);
  }, [key]);
  useEffect(() => { void load(); }, [load]);

  async function run(label: string, fn: (r: string) => Promise<unknown>) {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: done.` }); await load(); onChange(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function download(name: string) {
    try {
      const res = await fetch(`${API_URL}/api/v1/admin/export/${name}.csv`, { credentials: 'include', headers: { 'x-h5-client': 'web' } });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `joyloop-${name}.csv`;
      document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      setMsg({ ok: true, text: `Exported ${name}.` });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const bulkBody = (): Record<string, unknown> => bulk === 'feature' ? { featured: true } : bulk === 'unfeature' ? { featured: false } : { status: bulk };

  return (
    <section className="card" aria-labelledby="tools-h">
      <h2 id="tools-h">Bulk changes, exports and history</h2>
      <div className="field"><label htmlFor="tools-reason">Reason (recorded in the audit log)</label><input id="tools-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. weekly featured rotation" /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Change several games at once</h3>
      <fieldset className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <legend className="small">Games</legend>
        {games.map((g) => <label key={g.slug} className="small"><input type="checkbox" checked={picked.includes(g.slug)} onChange={() => toggle(picked, setPicked, g.slug)} /> {g.title}</label>)}
      </fieldset>
      <div className="row">
        <label htmlFor="bulk-action" className="small">Action</label>
        <select id="bulk-action" value={bulk} onChange={(e) => setBulk(e.target.value)}>
          <option value="feature">Feature</option><option value="unfeature">Unfeature</option><option value="published">Publish</option><option value="hidden">Hide</option>
        </select>
        <button className="btn small" disabled={!picked.length} onClick={() => void run(`Updated ${picked.length} games`, (r) => api('/admin/games/bulk', { method: 'POST', body: { slugs: picked, ...bulkBody(), reason: r } }).then(() => setPicked([])))}>Apply to {picked.length} selected</button>
      </div>
      <p className="small muted">All selected games change together, or none do if any cannot (for example, an unlicensed game cannot be published).</p>

      {reports.length > 0 && <>
        <h3>Close several reports</h3>
        <fieldset className="stack" style={{ gap: 4 }}>
          <legend className="small">Open reports</legend>
          {reports.map((r) => <label key={r.id} className="small"><input type="checkbox" checked={pickedReports.includes(r.id)} onChange={() => toggle(pickedReports, setPickedReports, r.id)} /> {r.slug} · {r.kind}: {r.message.slice(0, 80)}</label>)}
        </fieldset>
        <div className="row">
          <button className="btn small" disabled={!pickedReports.length} onClick={() => void run(`Resolved ${pickedReports.length} reports`, (r) => api('/admin/reports/bulk', { method: 'POST', body: { ids: pickedReports, status: 'resolved', reason: r } }).then(() => setPickedReports([])))}>Resolve selected</button>
          <button className="btn secondary small" disabled={!pickedReports.length} onClick={() => void run(`Dismissed ${pickedReports.length} reports`, (r) => api('/admin/reports/bulk', { method: 'POST', body: { ids: pickedReports, status: 'dismissed', reason: r } }).then(() => setPickedReports([])))}>Dismiss selected</button>
        </div>
      </>}

      <h3>Export to a spreadsheet</h3>
      <p className="small muted">CSV files open in Excel, Numbers and Google Sheets. Each export is recorded in the audit log.</p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {EXPORTS.filter(([, , adminOnly]) => isAdmin || !adminOnly).map(([name, label]) => <button key={name} className="btn ghost small" onClick={() => void download(name)}>Export {label}</button>)}
      </div>

      <h3>Trash</h3>
      {trash.length === 0 ? <p className="muted small">The trash is empty.</p> : (
        <table className="table"><thead><tr><th>Item</th><th>Deleted</th><th /></tr></thead>
          <tbody>{trash.map((t) => (
            <tr key={`${t.kind}:${t.id}`}><td>{t.title} <span className="small muted">({t.kind})</span></td><td className="small">{new Date(t.deletedAt).toLocaleString()}{t.deletedBy ? ` by ${t.deletedBy}` : ''}</td>
              <td className="row">
                <button className="btn ghost small" onClick={() => void run(`Restored ${t.title}`, (r) => api(`/admin/trash/${t.kind}/${t.id}/restore`, { method: 'POST', body: { reason: r } }))}>Restore {t.title}</button>
                {isAdmin && <button className="btn ghost small" onClick={() => void run(`Deleted ${t.title} for good`, (r) => api(`/admin/trash/${t.kind}/${t.id}`, { method: 'DELETE', body: { reason: r } }))}>Delete for good</button>}
              </td></tr>))}</tbody></table>
      )}

      <h3>Settings history</h3>
      <div className="row"><label htmlFor="hist-key" className="small">Setting</label>
        <select id="hist-key" value={key} onChange={(e) => setKey(e.target.value as typeof key)}><option value="badges">Badge rules</option><option value="rewards">Reward rules</option></select></div>
      <table className="table"><thead><tr><th>Version</th><th>When and who</th><th>Reason</th><th>Values</th><th /></tr></thead>
        <tbody>{history.map((h) => (
          <tr key={h.version}><td>{h.version}{h.current ? ' (current)' : ''}</td><td className="small">{new Date(h.at).toLocaleString()} · {h.actor ?? 'system'}</td>
            <td className="small">{h.reason}{h.rolledBackFrom ? ` (rollback to ${h.rolledBackFrom})` : ''}</td>
            <td className="small"><code>{JSON.stringify(h.value)}</code></td>
            <td>{isAdmin && !h.current && <button className="btn ghost small" onClick={() => void run(`Rolled back to version ${h.version}`, (r) => api(`/admin/settings/${key}/rollback`, { method: 'POST', body: { version: h.version, reason: r } }))}>Roll back to {h.version}</button>}</td></tr>
        ))}</tbody></table>
    </section>
  );
}
