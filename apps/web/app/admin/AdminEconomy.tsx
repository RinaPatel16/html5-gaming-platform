'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Eco { rules: Record<string, number>; flags: Record<string, boolean>; coins: { issued: number; spent: number }; items: { id: string; name: string; active: boolean; price_coins: number | null; price_minor: number | null; currency: string; sold: number; gifted: number }[] }

/** Coins, shop and gifting settings (GAM-009, MON-005, GAM-012) and event sponsorships (TRN-007). Admin only; changes need a reason. */
export function AdminEconomy() {
  const [eco, setEco] = useState<Eco | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [grant, setGrant] = useState({ username: '', amount: '50' });
  const [sponsor, setSponsor] = useState({ event: '', name: '', contractId: '' });
  const load = useCallback(async () => { setEco(await api('/admin/economy')); }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  if (!eco) return null;
  return (
    <section className="card" aria-labelledby="aec-h">
      <h2 id="aec-h">Coins, shop and sponsorships</h2>
      <p className="muted small">Coins are {eco.flags.coins ? 'on' : 'off'}, the shop is {eco.flags['item-shop'] ? 'on' : 'off'}, gifting is {eco.flags.gifting ? 'on' : 'off'} (feature flags). Coins have no cash value and can&apos;t be bought. Issued {eco.coins.issued}, spent {eco.coins.spent}.</p>
      <div className="field"><label htmlFor="aec-reason">Reason (audit log)</label><input id="aec-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Rules</h3>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {Object.entries(eco.rules).map(([k, v]) => (
          <div className="field" key={k}><label htmlFor={`aec-${k}`}>{k}</label><input id={`aec-${k}`} type="number" min={0} value={v} onChange={(e) => setEco({ ...eco, rules: { ...eco.rules, [k]: Number(e.target.value) } })} /></div>
        ))}
      </div>
      <button className="btn" onClick={() => run(() => api('/admin/economy/rules', { method: 'PUT', body: { ...eco.rules, reason } }), 'Rules saved.')}>Save rules</button>

      <h3>Shop items</h3>
      <table className="table"><thead><tr><th>Item</th><th>Coins</th><th>Money</th><th>Sold</th><th>Gifted</th><th /></tr></thead>
        <tbody>{eco.items.map((i) => (
          <tr key={i.id}><td>{i.name}</td><td>{i.price_coins ?? '—'}</td><td>{i.price_minor ? `${i.price_minor / 100} ${i.currency}` : 'not set'}</td><td>{i.sold}</td><td>{i.gifted}</td>
            <td><button className="btn ghost small" onClick={() => run(() => api(`/admin/shop/${i.id}`, { method: 'PUT', body: { active: !i.active, priceCoins: i.price_coins, priceMinor: i.price_minor, reason } }), i.active ? 'Item hidden.' : 'Item shown.')}>{i.active ? 'Hide' : 'Show'}</button></td></tr>
        ))}</tbody></table>

      <h3>Give coins (support)</h3>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api('/admin/coins/grant', { method: 'POST', body: { username: grant.username, amount: Number(grant.amount), reason } }), 'Coins given.'); }}>
        <div className="field"><label htmlFor="aec-user">Username</label><input id="aec-user" value={grant.username} onChange={(e) => setGrant({ ...grant, username: e.target.value })} /></div>
        <div className="field"><label htmlFor="aec-amt">Coins (max 500)</label><input id="aec-amt" type="number" min={1} max={500} value={grant.amount} onChange={(e) => setGrant({ ...grant, amount: e.target.value })} /></div>
        <button className="btn">Give</button>
      </form>

      <h3>Event sponsorship</h3>
      <p className="small muted">Setting a sponsor takes the event offline. Another admin approves it once the sponsor contract is signed and covers the event dates. Rewards stay non-cash.</p>
      <form className="row" style={{ flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void run(() => api(`/admin/events/${sponsor.event}/sponsor`, { method: 'PUT', body: { sponsorName: sponsor.name || null, contractId: sponsor.contractId || null, reason } }), 'Sponsor saved. Waiting for another admin to approve.'); }}>
        <div className="field"><label htmlFor="aes-ev">Event address</label><input id="aes-ev" value={sponsor.event} onChange={(e) => setSponsor({ ...sponsor, event: e.target.value })} /></div>
        <div className="field"><label htmlFor="aes-name">Sponsor name</label><input id="aes-name" value={sponsor.name} onChange={(e) => setSponsor({ ...sponsor, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="aes-c">Contract id</label><input id="aes-c" value={sponsor.contractId} onChange={(e) => setSponsor({ ...sponsor, contractId: e.target.value })} /></div>
        <button className="btn">Save sponsor</button>
        <button type="button" className="btn ghost" onClick={() => run(() => api(`/admin/events/${sponsor.event}/sponsor/approve`, { method: 'POST', body: { reason } }), 'Sponsorship approved. The event can be published.')}>Approve sponsorship</button>
      </form>
    </section>
  );
}
