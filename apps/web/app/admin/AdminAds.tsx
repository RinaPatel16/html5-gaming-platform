'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Creative { id: string; name: string; format: string; title: string; link: string; audience: string; weight: number; active: boolean; impressions: number; clicks: number }
type Rules = Record<string, number>;
interface Day { day: string; ours: { impressions: number; clicks: number; invalid: number; rewarded: number }; network: { impressions: number; clicks: number } | null; impressionGapPercent: number | null; clickGapPercent: number | null }

/** House ads, ad rules, invalid traffic and reconciliation (MON-001, MON-002, MON-007, ADM-011). Admin only; changes need a reason. */
export function AdminAds() {
  const [enabled, setEnabled] = useState(false);
  const [rules, setRules] = useState<Rules>({});
  const [creatives, setCreatives] = useState<Creative[]>([]);
  const [rec, setRec] = useState<{ days: Day[]; invalidReasons: { reason: string; n: number }[] } | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ name: '', format: 'banner', title: '', body: '', link: '/', audience: 'all' });
  const today = new Date().toISOString().slice(0, 10);
  const [report, setReport] = useState({ day: today, impressions: '', clicks: '' });
  const load = useCallback(async () => {
    const a = await api<{ enabled: boolean; rules: Rules; creatives: Creative[] }>('/admin/ads');
    setEnabled(a.enabled); setRules(a.rules); setCreatives(a.creatives);
    const from = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
    setRec(await api(`/admin/ads/reconciliation?from=${from}&to=${today}`));
  }, [today]);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  return (
    <section className="card" aria-labelledby="aa-h">
      <h2 id="aa-h">Ads</h2>
      <p className="muted small">Ads are {enabled ? 'on' : 'off'} (feature flag ads). Only our own house ads exist; no ad network is connected. Under-16s, child profiles, ad-free players and games with publisher ads never get ads.</p>
      <div className="field"><label htmlFor="aa-reason">Reason (audit log)</label><input id="aa-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Rules</h3>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 8 }}>
        {Object.entries(rules).map(([k, v]) => (
          <div className="field" key={k}><label htmlFor={`aa-${k}`}>{k}</label>
            <input id={`aa-${k}`} type="number" value={v} onChange={(e) => setRules({ ...rules, [k]: Number(e.target.value) })} /></div>
        ))}
      </div>
      <button className="btn" onClick={() => run(() => api('/admin/ads/rules', { method: 'PUT', body: { ...rules, reason } }), 'Rules saved.')}>Save rules</button>

      <h3>Creatives (last 30 days, valid traffic only)</h3>
      <table className="table"><thead><tr><th>Name</th><th>Format</th><th>Audience</th><th>Impressions</th><th>Clicks</th><th /></tr></thead>
        <tbody>{creatives.map((c) => (
          <tr key={c.id}>
            <td>{c.name} <span className="muted small">→ {c.link}</span></td><td>{c.format}</td><td>{c.audience}</td><td>{c.impressions}</td><td>{c.clicks}</td>
            <td><button className="btn ghost" onClick={() => run(() => api(`/admin/ads/creatives/${c.id}`, { method: 'PATCH', body: { active: !c.active, reason } }), c.active ? 'Paused.' : 'Resumed.')}>{c.active ? 'Pause' : 'Resume'}</button></td>
          </tr>))}</tbody></table>
      <details><summary>Add a house ad</summary>
        <form onSubmit={(e) => { e.preventDefault(); void run(() => api('/admin/ads/creatives', { method: 'POST', body: { ...form, reason } }), 'Added.'); }}>
          {(['name', 'title', 'body', 'link'] as const).map((k) => (
            <div className="field" key={k}><label htmlFor={`aac-${k}`}>{k === 'link' ? 'Link (a page on this site, like /daily)' : k}</label><input id={`aac-${k}`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
          ))}
          <div className="field"><label htmlFor="aac-format">Format</label><select id="aac-format" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })}>{['banner', 'native', 'interstitial', 'rewarded'].map((f) => <option key={f}>{f}</option>)}</select></div>
          <div className="field"><label htmlFor="aac-aud">Audience</label><select id="aac-aud" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}><option value="all">everyone eligible</option><option value="16+">signed-in 16+ only</option></select></div>
          <button className="btn">Add</button>
        </form>
      </details>

      <h3>Reconciliation (last 7 days)</h3>
      {rec && (
        <table className="table" data-testid="ads-reconciliation"><thead><tr><th>Day</th><th>Our impressions</th><th>Network</th><th>Gap</th><th>Our clicks</th><th>Invalid</th><th>Rewarded</th></tr></thead>
          <tbody>{rec.days.map((d) => (
            <tr key={d.day}><td>{d.day}</td><td>{d.ours.impressions}</td><td>{d.network?.impressions ?? '—'}</td><td>{d.impressionGapPercent === null ? '—' : `${d.impressionGapPercent}%`}</td><td>{d.ours.clicks}</td><td>{d.ours.invalid}</td><td>{d.ours.rewarded}</td></tr>
          ))}</tbody></table>
      )}
      {rec && rec.invalidReasons.length > 0 && <p className="small">Invalid traffic: {rec.invalidReasons.map((r) => `${r.reason} (${r.n})`).join(', ')}</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/admin/ads/network-reports/${report.day}`, { method: 'PUT', body: { network: 'house', impressions: Number(report.impressions), clicks: Number(report.clicks), reason } }), 'Network numbers saved.'); }}>
        <div className="field"><label htmlFor="aar-day">Network report day</label><input id="aar-day" type="date" value={report.day} onChange={(e) => setReport({ ...report, day: e.target.value })} /></div>
        <div className="field"><label htmlFor="aar-imp">Impressions</label><input id="aar-imp" type="number" min={0} value={report.impressions} onChange={(e) => setReport({ ...report, impressions: e.target.value })} /></div>
        <div className="field"><label htmlFor="aar-clk">Clicks</label><input id="aar-clk" type="number" min={0} value={report.clicks} onChange={(e) => setReport({ ...report, clicks: e.target.value })} /></div>
        <button className="btn">Save network numbers</button>
      </form>
    </section>
  );
}
