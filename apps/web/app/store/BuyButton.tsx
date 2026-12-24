'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client-api';

/** Starts a checkout (MKT-001, MKT-003, MKT-004). Pay what you want asks for an amount of at least the minimum. */
export function BuyButton({ productId, bundleId, label, pwyw }: { productId?: string; bundleId?: string; label: string; pwyw?: { minMinor: number; suggestedMinor: number | null; currency: string } }) {
  const router = useRouter();
  const [amount, setAmount] = useState(pwyw ? String((pwyw.suggestedMinor ?? pwyw.minMinor) / 100) : '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const buy = async () => {
    setMsg(null);
    try {
      const body = { ...(productId ? { productId } : { bundleId }), ...(pwyw ? { amountMinor: Math.round(Number(amount) * 100) } : {}) };
      const r = await api<{ checkoutUrl?: string; owned?: boolean }>('/store/checkout', { method: 'POST', body });
      if (r.owned) { setMsg({ ok: true, text: 'Added to your library.' }); router.refresh(); return; }
      router.push(r.checkoutUrl!);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  return (
    <div className="stack">
      {pwyw && <div className="field"><label htmlFor={`amt-${productId}`}>Your price ({pwyw.currency})</label><input id={`amt-${productId}`} type="number" min={pwyw.minMinor / 100} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /><small className="muted">{pwyw.minMinor ? `At least ${pwyw.minMinor / 100}.` : 'Any amount, even nothing.'}{pwyw.suggestedMinor ? ` The studio suggests ${pwyw.suggestedMinor / 100}.` : ''}</small></div>}
      <button className="btn" onClick={() => void buy()}>{label}</button>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
