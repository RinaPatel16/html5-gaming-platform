'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Plan { id: string; name: string; period: 'month' | 'year'; priceMinor: number; currency: string; benefits: { id: string; text: string }[] }
interface Payment { id: string; description: string; amountMinor: number; refundedMinor: number; currency: string; status: string; receiptNo: string | null; createdAt: string; testMode: boolean }
interface Mine { subscription: { plan: { name: string }; status: string; renewsAt: string | null; endsAt: string | null; cancelAtPeriodEnd: boolean; testMode: boolean } | null; benefits: { id: string; text: string }[]; payments: Payment[] }
interface Stat { slug: string; title: string; runs: number; best: number; average: number; median: number; playMinutes: number; runs30d: number; average30d: number | null }

export const money = (minor: number, currency: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString() : '');

/** Premium (MON-003, MON-004): plans, the player's subscription, receipts, cancel/resume and detailed stats. */
export function Premium() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [me, setMe] = useState<User | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [stats, setStats] = useState<Stat[] | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const p = await api<{ enabled: boolean; plans: Plan[] }>('/premium');
    setEnabled(p.enabled); setPlans(p.plans);
    const u = await getMe(); setMe(u);
    if (u && u.kind === 'player') {
      const m = await api<Mine>('/me/subscription'); setMine(m);
      if (m.benefits.some((b) => b.id === 'detailed-stats')) setStats((await api<{ games: Stat[] }>('/me/stats/detailed')).games);
    }
  }, []);
  useEffect(() => { void load().catch((e) => setMsg((e as Error).message)); }, [load]);

  async function buy(planId: string) {
    setMsg(null);
    try { const r = await api<{ checkoutUrl: string }>('/me/subscription', { method: 'POST', body: { planId } }); location.href = r.checkoutUrl; }
    catch (e) { setMsg((e as Error).message); }
  }
  const act = async (path: string, ok: string) => { try { await api(path, { method: 'POST' }); setMsg(ok); await load(); } catch (e) { setMsg((e as Error).message); } };

  if (enabled === null) return <div className="skeleton" style={{ height: 200 }} />;
  const sub = mine?.subscription;
  const live = sub && ['active', 'past_due'].includes(sub.status);
  return (
    <div className="stack">
      <h1>Premium</h1>
      {!enabled && <p className="notice">Premium is not available yet. Every game stays free to play.</p>}
      {enabled && <p className="notice warn" role="note">Test mode: payments go to a test provider and no money is charged.</p>}
      {msg && <p className="notice" role="status">{msg}</p>}

      {live && sub && (
        <section className="card" aria-labelledby="sub-h" data-testid="my-premium">
          <h2 id="sub-h">Your Premium</h2>
          <p><b>{sub.plan.name}</b>: {sub.status === 'past_due' ? `payment failed. Benefits continue until ${day(sub.endsAt)} while you update your payment.` : sub.cancelAtPeriodEnd ? `cancelled. Benefits last until ${day(sub.endsAt)}, then nothing renews.` : `renews on ${day(sub.renewsAt)}.`}</p>
          <ul>{mine!.benefits.map((b) => <li key={b.id}>{b.text}</li>)}</ul>
          {sub.cancelAtPeriodEnd
            ? <button className="btn" onClick={() => act('/me/subscription/resume', 'Premium will renew again.')}>Keep Premium</button>
            : <button className="btn secondary" onClick={() => act('/me/subscription/cancel', 'Cancelled. You keep Premium until the end of the paid period.')}>Cancel Premium</button>}
        </section>
      )}

      {enabled && !live && (
        <section className="card" aria-labelledby="plans-h">
          <h2 id="plans-h">Plans</h2>
          {plans.length === 0 ? <p className="muted">No plans are on offer right now.</p> : (
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 12 }}>
              {plans.map((p) => (
                <div key={p.id} className="card">
                  <h3 style={{ marginTop: 0 }}>{p.name}</h3>
                  <p style={{ fontSize: '1.4em', margin: 0 }}><b>{money(p.priceMinor, p.currency)}</b> <span className="small muted">a {p.period}</span></p>
                  <ul className="small">{p.benefits.map((b) => <li key={b.id}>{b.text}</li>)}</ul>
                  {!me || me.kind === 'guest'
                    ? <Link className="btn" href="/register">Create an account to subscribe</Link>
                    : <button className="btn" onClick={() => buy(p.id)}>Choose {p.name}</button>}
                </div>
              ))}
            </div>
          )}
          <p className="small muted">Renews automatically until you cancel. Cancel any time from this page; you keep Premium until the end of the period you paid for. Adults only. Premium never gives an advantage on leaderboards, and nothing is random.</p>
        </section>
      )}

      {stats && (
        <section className="card" aria-labelledby="stats-h" data-testid="detailed-stats">
          <h2 id="stats-h">Detailed stats</h2>
          {stats.length === 0 ? <p className="muted">Finish a game to see your stats here.</p> : (
            <table className="table"><thead><tr><th>Game</th><th>Runs</th><th>Best</th><th>Average</th><th>Median</th><th>Minutes</th><th>Last 30 days</th></tr></thead>
              <tbody>{stats.map((s) => <tr key={s.slug}><td><Link href={`/game/${s.slug}`}>{s.title}</Link></td><td>{s.runs}</td><td>{s.best}</td><td>{s.average}</td><td>{s.median}</td><td>{s.playMinutes}</td><td>{s.runs30d} runs{s.average30d !== null ? `, avg ${s.average30d}` : ''}</td></tr>)}</tbody></table>
          )}
        </section>
      )}

      {mine && mine.payments.length > 0 && (
        <section className="card" aria-labelledby="pay-h">
          <h2 id="pay-h">Payments and receipts</h2>
          <table className="table"><thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Status</th><th /></tr></thead>
            <tbody>{mine.payments.map((p) => (
              <tr key={p.id}><td>{day(p.createdAt)}</td><td>{p.description}{p.testMode ? ' (test)' : ''}</td><td>{money(p.amountMinor, p.currency)}{p.refundedMinor ? `, ${money(p.refundedMinor, p.currency)} refunded` : ''}</td><td>{p.status.replace('_', ' ')}</td>
                <td>{p.receiptNo && <button className="btn ghost small" onClick={async () => setReceipt((await api<{ text: string }>(`/me/payments/${p.id}/receipt`)).text)}>Receipt {p.receiptNo}</button>}</td></tr>
            ))}</tbody></table>
          {receipt && <pre className="card small" data-testid="receipt" style={{ whiteSpace: 'pre-wrap' }}>{receipt}</pre>}
        </section>
      )}
    </div>
  );
}
