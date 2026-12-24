'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Plan { id: string; name: string; period: 'month' | 'year'; priceMinor: number | null; currency: string; benefits: { id: string }[]; active: boolean }
interface Payment { id: string; description: string; amount_minor: number; refunded_minor: number; currency: string; status: string; receipt_no: string | null; created_at: string; test_mode: boolean; username: string | null }
interface Day { day: string; currency: string; paid: number; failed: number; grossMinor: number; refundedMinor: number; netMinor: number; testMode: boolean }
interface Contract { id: string; counterparty: string; kind: string; status: string; starts_at: string | null; ends_at: string | null; ending_soon: boolean; notes: string }

const money = (m: number, c: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: c }).format(m / 100);

/** Premium plans, payments and refunds, revenue reconciliation and the contracts register (ADM-011). Admin only; changes need a reason. */
export function AdminPremium() {
  const [data, setData] = useState<{ enabled: boolean; plans: Plan[]; subscriptions: Record<string, number>; payments: Payment[] } | null>(null);
  const [rec, setRec] = useState<{ days: Day[]; paymentsWithoutEvent: unknown[]; eventsWithoutSubscription: unknown[] } | null>(null);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [price, setPrice] = useState<Record<string, string>>({});
  const [contract, setContract] = useState({ counterparty: '', kind: 'game-provider', status: 'draft', endsAt: '' });
  const [premiumGame, setPremiumGame] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const load = useCallback(async () => {
    setData(await api('/admin/premium'));
    const from = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    setRec(await api(`/admin/payments/reconciliation?from=${from}&to=${today}`));
    setContracts((await api<{ items: Contract[] }>('/admin/contracts')).items);
  }, [today]);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  if (!data) return null;
  const savePlan = (p: Plan, active: boolean) => {
    const v = price[p.id] ?? (p.priceMinor ? String(p.priceMinor / 100) : '');
    const priceMinor = v ? Math.round(Number(v) * 100) : null;
    return run(() => api(`/admin/plans/${p.id}`, { method: 'PUT', body: { name: p.name, period: p.period, priceMinor, currency: p.currency, benefits: p.benefits.map((b) => b.id), active, reason } }), 'Plan saved.');
  };
  return (
    <section className="card" aria-labelledby="apm-h">
      <h2 id="apm-h">Premium and payments</h2>
      <p className="muted small">Premium is {data.enabled ? 'on' : 'off'} (feature flag subscriptions). Only the test payment provider exists: no money moves. Prices are the owner&apos;s decision.</p>
      <p className="small">Subscriptions: {Object.entries(data.subscriptions).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}</p>
      <div className="field"><label htmlFor="apm-reason">Reason (audit log)</label><input id="apm-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Plans</h3>
      <table className="table"><thead><tr><th>Plan</th><th>Price</th><th>Offered</th><th /></tr></thead>
        <tbody>{data.plans.map((p) => (
          <tr key={p.id}><td>{p.name}</td>
            <td><label className="sr-only" htmlFor={`apm-price-${p.id}`}>Price for {p.name} ({p.currency})</label>
              <input id={`apm-price-${p.id}`} type="number" min={1} step="0.01" style={{ width: 100 }} placeholder="not set" value={price[p.id] ?? (p.priceMinor ? String(p.priceMinor / 100) : '')} onChange={(e) => setPrice({ ...price, [p.id]: e.target.value })} /> {p.currency}</td>
            <td>{p.active ? 'yes' : 'no'}</td>
            <td><button className="btn ghost small" onClick={() => savePlan(p, p.active)}>Save price</button> <button className="btn ghost small" onClick={() => savePlan(p, !p.active)}>{p.active ? 'Stop offering' : 'Offer'}</button></td></tr>
        ))}</tbody></table>

      <h3>Recent payments</h3>
      {data.payments.length === 0 ? <p className="muted small">No payments yet.</p> : (
        <table className="table"><thead><tr><th>Date</th><th>Player</th><th>What</th><th>Amount</th><th>Status</th><th /></tr></thead>
          <tbody>{data.payments.map((p) => (
            <tr key={p.id}><td>{p.created_at.slice(0, 10)}</td><td>{p.username ?? '(deleted)'}</td><td>{p.description}{p.test_mode ? ' (test)' : ''}</td>
              <td>{money(p.amount_minor, p.currency)}{p.refunded_minor ? ` (${money(p.refunded_minor, p.currency)} refunded)` : ''}</td><td>{p.status}</td>
              <td>{['succeeded', 'partially_refunded'].includes(p.status) && <button className="btn ghost small" onClick={() => run(() => api(`/admin/payments/${p.id}/refund`, { method: 'POST', body: { reason } }), 'Refunded.')}>Refund the rest</button>}</td></tr>
          ))}</tbody></table>
      )}

      <h3>Revenue reconciliation (30 days)</h3>
      {rec && (
        <>
          <table className="table" data-testid="revenue-reconciliation"><thead><tr><th>Day</th><th>Paid</th><th>Failed</th><th>Gross</th><th>Refunded</th><th>Net</th></tr></thead>
            <tbody>{rec.days.map((d) => <tr key={d.day + d.currency}><td>{d.day}{d.testMode ? ' (test)' : ''}</td><td>{d.paid}</td><td>{d.failed}</td><td>{money(d.grossMinor, d.currency)}</td><td>{money(d.refundedMinor, d.currency)}</td><td>{money(d.netMinor, d.currency)}</td></tr>)}</tbody></table>
          <p className="small">{rec.paymentsWithoutEvent.length} payments with no provider event; {rec.eventsWithoutSubscription.length} provider events for unknown subscriptions.</p>
        </>
      )}

      <h3>Premium games</h3>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/admin/games/${premiumGame}/subscriber-only`, { method: 'PUT', body: { value: true, reason } }), 'Game is now Premium only.'); }}>
        <div className="field"><label htmlFor="apm-game">Game slug</label><input id="apm-game" value={premiumGame} onChange={(e) => setPremiumGame(e.target.value)} /></div>
        <button className="btn">Make Premium only</button>
        <button type="button" className="btn ghost" onClick={() => run(() => api(`/admin/games/${premiumGame}/subscriber-only`, { method: 'PUT', body: { value: false, reason } }), 'Game is free to everyone again.')}>Make free again</button>
      </form>

      <h3>Contracts</h3>
      <table className="table" data-testid="contracts"><thead><tr><th>Counterparty</th><th>Kind</th><th>Status</th><th>Ends</th></tr></thead>
        <tbody>{contracts.map((c) => <tr key={c.id}><td>{c.counterparty} <code className="small muted">{c.id}</code></td><td>{c.kind}</td><td>{c.status}</td><td>{c.ends_at?.slice(0, 10) ?? '—'}{c.ending_soon ? ' ⚠ ending soon' : ''}</td></tr>)}</tbody></table>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api('/admin/contracts', { method: 'POST', body: { ...contract, endsAt: contract.endsAt || null, reason } }), 'Contract recorded.'); }}>
        <div className="field"><label htmlFor="apc-who">Counterparty</label><input id="apc-who" value={contract.counterparty} onChange={(e) => setContract({ ...contract, counterparty: e.target.value })} /></div>
        <div className="field"><label htmlFor="apc-kind">Kind</label><select id="apc-kind" value={contract.kind} onChange={(e) => setContract({ ...contract, kind: e.target.value })}>{['game-provider', 'ad-network', 'payment-provider', 'sponsor', 'other'].map((k) => <option key={k}>{k}</option>)}</select></div>
        <div className="field"><label htmlFor="apc-status">Status</label><select id="apc-status" value={contract.status} onChange={(e) => setContract({ ...contract, status: e.target.value })}>{['draft', 'awaiting-owner', 'signed', 'ended'].map((k) => <option key={k}>{k}</option>)}</select></div>
        <div className="field"><label htmlFor="apc-end">Ends</label><input id="apc-end" type="date" value={contract.endsAt} onChange={(e) => setContract({ ...contract, endsAt: e.target.value })} /></div>
        <button className="btn">Add contract</button>
      </form>
    </section>
  );
}
