'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Dash {
  days: number; active: { dau: number; wau: number; mau: number }; loadSuccess: number | null; loads: number; startConversion: number | null; finishRate: number | null;
  retention: { cohort: number; d1: number | null; d7: number | null; d1Eligible: number; d7Eligible: number };
  daily: { day: string; players: number; started: number; finished: number; loadsOk: number; loadsFailed: number }[];
  loadsByGame: { game: string; ok: number; failed: number; successRate: number | null; avgMs: number | null }[];
  events: { name: string; n: number }[]; consentedPlayers: number; notes: string;
}
interface Exp { key: string; description: string; status: string; stop_reason: string | null; variants: { key: string; weight: number }[] }
interface Results { arms: { variant: string; players: number; started: number; finished: number; finishRate: number | null }[]; breaches: string[]; enoughData: boolean; status: string; stopReason: string | null }

const pct = (v: number | null) => (v === null ? '–' : `${v}%`);

/** ANA-002 dashboard and ANA-003 experiments. Numbers are real counts from this database; nothing is estimated. */
export function AdminAnalytics({ isAdmin }: { isAdmin: boolean }) {
  const [d, setD] = useState<Dash | null>(null);
  const [days, setDays] = useState(28);
  const [exps, setExps] = useState<Exp[]>([]);
  const [results, setResults] = useState<Record<string, Results>>({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ key: '', description: '', variant: 'b', maxDrop: 10, minSample: 100 });

  const load = useCallback(async () => {
    const [dash, e] = await Promise.all([api<Dash>(`/admin/analytics?days=${days}`), api<{ items: Exp[] }>('/admin/experiments')]);
    setD(dash); setExps(e.items);
  }, [days]);
  useEffect(() => { void load(); }, [load]);

  async function change(label: string, fn: (r: string) => Promise<unknown>) {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: done.` }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  return (
    <section className="card" aria-labelledby="ana-h">
      <h2 id="ana-h">Analytics</h2>
      <div className="row"><label htmlFor="ana-days">Period</label>
        <select id="ana-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 28, 90].map((n) => <option key={n} value={n}>Last {n} days</option>)}</select></div>
      {!d ? <div className="skeleton" style={{ height: 160 }} /> : (
        <>
          <table className="table" aria-label="Key metrics"><tbody>
            <tr><th scope="row">Active players (day / week / month)</th><td>{d.active.dau} / {d.active.wau} / {d.active.mau}</td></tr>
            <tr><th scope="row">Game load success</th><td>{pct(d.loadSuccess)} of {d.loads} loads</td></tr>
            <tr><th scope="row">Runs started per successful load</th><td>{pct(d.startConversion)}</td></tr>
            <tr><th scope="row">Runs finished</th><td>{pct(d.finishRate)}</td></tr>
            <tr><th scope="row">Retention, day 1 / day 7</th><td>{pct(d.retention.d1)} ({d.retention.d1Eligible} players) / {pct(d.retention.d7)} ({d.retention.d7Eligible} players)</td></tr>
            <tr><th scope="row">Players who allow analytics</th><td>{d.consentedPlayers}</td></tr>
          </tbody></table>
          <p className="small muted">{d.notes}</p>
          <details><summary>Daily breakdown</summary>
            <table className="table"><thead><tr><th>Day</th><th>Players</th><th>Started</th><th>Finished</th><th>Loads ok</th><th>Loads failed</th></tr></thead>
              <tbody>{d.daily.map((r) => <tr key={r.day}><td>{String(r.day).slice(0, 10)}</td><td>{r.players}</td><td>{r.started}</td><td>{r.finished}</td><td>{r.loadsOk}</td><td>{r.loadsFailed}</td></tr>)}</tbody></table>
          </details>
          <details><summary>Load success by game</summary>
            <table className="table"><thead><tr><th>Game</th><th>Loaded</th><th>Failed</th><th>Success</th><th>Avg load</th></tr></thead>
              <tbody>{d.loadsByGame.map((r) => <tr key={r.game}><td>{r.game}</td><td>{r.ok}</td><td>{r.failed}</td><td>{pct(r.successRate)}</td><td>{r.avgMs === null ? '–' : `${r.avgMs} ms`}</td></tr>)}</tbody></table>
          </details>
          <details><summary>Product events (opted-in players)</summary>
            {d.events.length ? <ul>{d.events.map((e) => <li key={e.name}>{e.name}: {e.n}</li>)}</ul> : <p className="small muted">None yet.</p>}
          </details>
        </>
      )}

      <h3>Experiments</h3>
      <div className="field"><label htmlFor="exp-reason">Reason for experiment changes</label><input id="exp-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {exps.length === 0 ? <p className="small muted">No experiments yet.</p> : (
        <table className="table"><thead><tr><th>Experiment</th><th>Status</th><th /></tr></thead>
          <tbody>{exps.map((e) => (
            <tr key={e.key}><td><b>{e.key}</b><div className="small muted">{e.description} · {e.variants.map((v) => `${v.key} ${v.weight}`).join(' / ')}</div>
              {results[e.key] && <div className="small">{results[e.key]!.arms.map((a) => `${a.variant}: ${a.finished}/${a.started} finished (${a.finishRate === null ? '–' : Math.round(a.finishRate * 100) + '%'})`).join(' · ')}{results[e.key]!.breaches.length ? ` · guardrail breached by ${results[e.key]!.breaches.join(', ')}` : ''}{results[e.key]!.enoughData ? '' : ' · not enough data yet'}</div>}</td>
              <td>{e.status}{e.stop_reason ? <div className="small muted">{e.stop_reason}</div> : null}</td>
              <td><button className="btn ghost small" onClick={async () => { const r = await api<Results>(`/admin/experiments/${e.key}/results`); setResults({ ...results, [e.key]: r }); if (r.status !== e.status) await load(); }}>Results</button>
                {isAdmin && e.status === 'draft' && <button className="btn ghost small" onClick={() => change(`Started ${e.key}`, (r) => api(`/admin/experiments/${e.key}/start`, { method: 'POST', body: { reason: r } }))}>Start</button>}
                {isAdmin && e.status === 'running' && <button className="btn ghost small" onClick={() => change(`Stopped ${e.key}`, (r) => api(`/admin/experiments/${e.key}/stop`, { method: 'POST', body: { reason: r } }))}>Stop</button>}</td></tr>))}</tbody></table>
      )}
      {isAdmin && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void change('New experiment', (r) => api('/admin/experiments', { method: 'POST', body: { key: form.key, description: form.description, variants: [{ key: 'control', weight: 50 }, { key: form.variant, weight: 50 }], guardrail: { metric: 'finish_rate', maxDrop: form.maxDrop / 100, minSample: form.minSample }, reason: r } })); }}>
          <div className="field"><label htmlFor="exp-key">Key</label><input id="exp-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="bigger-play-button" /></div>
          <div className="field"><label htmlFor="exp-desc">What changes</label><input id="exp-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div className="field"><label htmlFor="exp-var">Variant name</label><input id="exp-var" value={form.variant} onChange={(e) => setForm({ ...form, variant: e.target.value })} /></div>
          <div className="field"><label htmlFor="exp-drop">Stop if finish rate falls by (%)</label><input id="exp-drop" type="number" min={1} max={50} value={form.maxDrop} onChange={(e) => setForm({ ...form, maxDrop: Number(e.target.value) })} /></div>
          <div className="field"><label htmlFor="exp-min">Minimum runs per arm</label><input id="exp-min" type="number" min={10} value={form.minSample} onChange={(e) => setForm({ ...form, minSample: Number(e.target.value) })} /></div>
          <button className="btn small">Create experiment</button>
        </form>
      )}
    </section>
  );
}
