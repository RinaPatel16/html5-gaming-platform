'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

const fmt = (m: number, c: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: c }).format(m / 100);
interface Data {
  enabled: boolean;
  studios: { id: string; name: string; contracts: { id: string; version: number; shareBp: number; holdDays: number; status: string }[] | null }[];
  products: { id: string; title: string; studio: string; kind: string }[];
  bundles: { id: string; title: string; price_minor: number; currency: string; status: string; items: { productId: string; shareBp: number }[] }[];
  payouts: { id: string; studio: string; period_end: string; amount_minor: number; currency: string; status: string }[];
  orders: { id: string; title: string; amount_minor: number; currency: string; status: string; payment_id: string | null; created_at: string }[];
}

/** Marketplace admin (MKT-001..005): contract offers, bundles, settlement, payouts and refunds. Every change needs a reason. */
export function AdminMarketplace() {
  const [d, setD] = useState<Data | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [offer, setOffer] = useState({ studioId: '', share: '', holdDays: '14', terms: '' });
  const [bundle, setBundle] = useState<{ title: string; price: string; items: Record<string, string> }>({ title: '', price: '', items: {} });
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 10));
  const load = () => api<Data>('/admin/marketplace').then(setD).catch((e) => setMsg({ ok: false, text: (e as Error).message }));
  useEffect(() => { void load(); }, []);
  const act = async (f: () => Promise<unknown>, ok: string) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); void load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  if (!d) return null;
  return (
    <section className="card stack" aria-labelledby="adm-mk">
      <h2 id="adm-mk">Marketplace</h2>
      <p className="small">{d.enabled ? 'The store is on (test payments only).' : 'The store is off. Turn on the marketplace flag only with the owner\u2019s approval.'}</p>
      <div className="field"><label htmlFor="mk-reason">Reason for marketplace changes</label><input id="mk-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Revenue-share contracts</h3>
      <p className="small muted">The platform share is a commercial decision for the owner. Each offer is a new version; the studio owner accepts it, and past sales keep their version.</p>
      <ul className="small">{d.studios.filter((s) => s.contracts).map((s) => <li key={s.id}>{s.name}: {s.contracts!.map((c) => `v${c.version} ${c.shareBp / 100}% ${c.status}`).join(', ')}</li>)}</ul>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/admin/studios/${offer.studioId}/contracts`, { method: 'POST', body: { platformShareBp: Math.round(Number(offer.share) * 100), holdDays: Number(offer.holdDays), terms: offer.terms, reason } }), 'Contract offered.'); }}>
        <div className="field"><label htmlFor="mk-studio">Studio</label><select id="mk-studio" value={offer.studioId} onChange={(e) => setOffer({ ...offer, studioId: e.target.value })}><option value="">Choose…</option>{d.studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="field"><label htmlFor="mk-share">Platform share (%)</label><input id="mk-share" type="number" min={0} max={100} step="0.01" value={offer.share} onChange={(e) => setOffer({ ...offer, share: e.target.value })} /></div>
        <div className="field"><label htmlFor="mk-hold">Hold days</label><input id="mk-hold" type="number" min={0} max={120} value={offer.holdDays} onChange={(e) => setOffer({ ...offer, holdDays: e.target.value })} /></div>
        <div className="field"><label htmlFor="mk-terms">Contract terms</label><textarea id="mk-terms" value={offer.terms} onChange={(e) => setOffer({ ...offer, terms: e.target.value })} /></div>
        <button className="btn small" type="submit">Offer contract</button>
      </form>

      <h3>Bundles</h3>
      {d.bundles.map((b) => <p key={b.id} className="row">{b.title} · {fmt(b.price_minor, b.currency)} · {b.status}
        <button className="btn ghost small" onClick={() => void act(() => api(`/admin/bundles/${b.id}/${b.status === 'listed' ? 'delist' : 'list'}`, { method: 'POST', body: { reason } }), 'Bundle updated.')}>{b.status === 'listed' ? 'Delist bundle' : 'List bundle'}</button></p>)}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const items = Object.entries(bundle.items).filter(([, v]) => Number(v) > 0).map(([productId, v]) => ({ productId, shareBp: Math.round(Number(v) * 100) })); void act(() => api('/admin/bundles', { method: 'POST', body: { title: bundle.title, priceMinor: Math.round(Number(bundle.price) * 100), items, reason } }), 'Bundle created.'); }}>
        <div className="row"><div className="field"><label htmlFor="mk-bt">Bundle title</label><input id="mk-bt" value={bundle.title} onChange={(e) => setBundle({ ...bundle, title: e.target.value })} /></div>
          <div className="field"><label htmlFor="mk-bp">Bundle price</label><input id="mk-bp" type="number" min={0} step="0.01" value={bundle.price} onChange={(e) => setBundle({ ...bundle, price: e.target.value })} /></div></div>
        <fieldset><legend className="small">Share of the bundle price per item (%; must add up to 100)</legend>
          {d.products.map((p) => <div key={p.id} className="row"><label htmlFor={`mk-i-${p.id}`} className="small">{p.title} ({p.studio})</label><input id={`mk-i-${p.id}`} type="number" min={0} max={100} step="0.01" style={{ width: 90 }} value={bundle.items[p.id] ?? ''} onChange={(e) => setBundle({ ...bundle, items: { ...bundle.items, [p.id]: e.target.value } })} /></div>)}
        </fieldset>
        <button className="btn small" type="submit">Create bundle</button>
      </form>

      <h3>Settlement and payouts</h3>
      <div className="row"><div className="field"><label htmlFor="mk-period">Settle up to</label><input id="mk-period" type="date" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
        <button className="btn small" onClick={() => void act(() => api('/admin/settlements', { method: 'POST', body: { periodEnd: period, reason } }), 'Settlement run.')}>Run settlement</button></div>
      <p className="small muted">The person who runs a settlement can&apos;t approve its payouts. Payouts are test only until a payout provider is approved.</p>
      {d.payouts.length > 0 && <table className="table"><tbody>{d.payouts.map((p) => <tr key={p.id}><td>{p.studio}</td><td>{p.period_end.slice(0, 10)}</td><td>{fmt(p.amount_minor, p.currency)}</td><td>{p.status}</td>
        <td className="row">{p.status === 'calculated' && <button className="btn small" onClick={() => void act(() => api(`/admin/payouts/${p.id}/approve`, { method: 'POST', body: { reason } }), 'Payout approved.')}>Approve payout</button>}
          {p.status === 'approved' && <button className="btn small" onClick={() => void act(() => api(`/admin/payouts/${p.id}/mark-paid`, { method: 'POST', body: { reason } }), 'Marked paid (test).')}>Mark paid (test)</button>}
          {['calculated', 'approved'].includes(p.status) && <button className="btn ghost small" onClick={() => void act(() => api(`/admin/payouts/${p.id}/hold`, { method: 'POST', body: { reason } }), 'Payout held.')}>Hold payout</button>}</td></tr>)}</tbody></table>}

      <h3>Recent orders</h3>
      {d.orders.length === 0 ? <p className="muted">No orders.</p> : <table className="table"><tbody>{d.orders.map((o) => <tr key={o.id}><td>{o.title}</td><td>{fmt(o.amount_minor, o.currency)}</td><td>{o.status}</td><td>{o.created_at.slice(0, 10)}</td>
        <td>{o.payment_id && o.status === 'paid' && <button className="btn ghost small" onClick={() => void act(() => api(`/admin/payments/${o.payment_id}/refund`, { method: 'POST', body: { reason } }), 'Refunded.')}>Refund order</button>}</td></tr>)}</tbody></table>}
    </section>
  );
}
