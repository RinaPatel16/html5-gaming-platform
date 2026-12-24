'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Item { id: string; kind: 'cosmetic' | 'consumable'; name: string; description: string; contents: string; priceCoins: number | null; priceMinor: number | null; currency: string; owned: boolean; style: string | null }
interface Wallet { coinsEnabled: boolean; coins: { earned: number; purchased: number; total: number }; consumables: { consumable: string; origin: string; quantity: number }[]; history: { amount: number; reason: string; created_at: string }[]; note: string }

const money = (m: number, c: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: c }).format(m / 100);
const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Item shop (MON-005), coins (GAM-009), streak shields (MON-006) and gifts to friends (GAM-012). */
export function Shop() {
  const [state, setState] = useState<{ off: boolean; items: Item[]; moneyEnabled: boolean; giftingEnabled: boolean } | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [giftTo, setGiftTo] = useState('');
  const [shieldDay, setShieldDay] = useState(isoDay(-1));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    try { const s = await api<{ items: Item[]; moneyEnabled: boolean; giftingEnabled: boolean }>('/shop'); setState({ off: false, ...s }); }
    catch { setState({ off: true, items: [], moneyEnabled: false, giftingEnabled: false }); }
    const u = await getMe(); setMe(u);
    if (u && u.kind === 'player') setWallet(await api<Wallet>('/me/wallet'));
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function buy(item: Item, payWith: 'coins' | 'money', gift = false) {
    setMsg(null);
    try {
      const r = await api<{ status: string; checkoutUrl?: string }>(`/shop/${item.id}/buy`, { method: 'POST', body: { payWith, idempotencyKey: crypto.randomUUID(), ...(gift ? { giftTo: giftTo.trim() } : {}) } });
      if (r.checkoutUrl) { location.href = r.checkoutUrl; return; }
      setMsg({ ok: true, text: gift ? `Sent ${item.name} to ${giftTo.trim()}.` : `${item.name} is yours.` });
      await load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function useShield() {
    setMsg(null);
    try { await api('/me/consumables/streak-shield/use', { method: 'POST', body: { day: shieldDay, idempotencyKey: crypto.randomUUID() } }); setMsg({ ok: true, text: `${shieldDay} is covered. Your streak keeps going.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  if (!state) return <div className="skeleton" style={{ height: 200 }} />;
  if (state.off) return <div className="card"><h1>Shop</h1><p className="notice">The shop is not open yet. Everything you need to play is free.</p></div>;
  const shields = wallet?.consumables.filter((c) => c.consumable === 'streak-shield').reduce((a, c) => a + c.quantity, 0) ?? 0;
  const signedIn = me && me.kind === 'player';
  return (
    <div className="stack">
      <h1>Shop</h1>
      <p className="muted">Everything here is cosmetic or a small convenience. You always see exactly what you get: nothing is random, and nothing helps you win.</p>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {signedIn && wallet ? (
        <section className="card" aria-labelledby="wallet-h" data-testid="wallet">
          <h2 id="wallet-h">Your coins: {wallet.coins.total}</h2>
          <p className="small muted">{wallet.coinsEnabled ? 'Earn coins by finishing quests. ' : 'Coins are switched off right now. '}{wallet.note}</p>
          {shields > 0 && (
            <div className="row" style={{ alignItems: 'end' }}>
              <div className="field"><label htmlFor="shield-day">Use a streak shield ({shields} left) on</label>
                <input id="shield-day" type="date" min={isoDay(-7)} max={isoDay(-1)} value={shieldDay} onChange={(e) => setShieldDay(e.target.value)} /></div>
              <button className="btn secondary" onClick={useShield}>Cover that day</button>
            </div>
          )}
        </section>
      ) : <p className="notice"><Link href="/register">Create an account</Link> to earn coins and use the shop.</p>}

      {state.giftingEnabled && signedIn && (
        <div className="field" style={{ maxWidth: 320 }}><label htmlFor="gift-to">Gift to a friend (username)</label><input id="gift-to" value={giftTo} onChange={(e) => setGiftTo(e.target.value)} /></div>
      )}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 12 }}>
        {state.items.map((i) => (
          <section key={i.id} className="card" aria-labelledby={`item-${i.id}`}>
            <h2 id={`item-${i.id}`} style={{ marginTop: 0 }}>{i.style ? <span aria-hidden="true" style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 7, border: `3px solid ${i.style}`, marginRight: 6 }} /> : null}{i.name}</h2>
            <p className="small">{i.description}</p>
            <p className="small muted">You get: {i.contents}</p>
            {i.owned ? <p className="badge">Owned</p> : signedIn && (
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {i.priceCoins && <button className="btn" onClick={() => buy(i, 'coins')}>Buy for {i.priceCoins} coins</button>}
                {state.moneyEnabled && i.priceMinor && <button className="btn secondary" onClick={() => buy(i, 'money')}>Buy for {money(i.priceMinor, i.currency)}</button>}
                {state.giftingEnabled && i.priceCoins && giftTo.trim().length >= 2 && <button className="btn ghost" onClick={() => buy(i, 'coins', true)}>Gift for {i.priceCoins} coins</button>}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
