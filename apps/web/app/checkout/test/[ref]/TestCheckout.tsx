'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

/** The test payment provider's checkout page. No card details are asked for and no money moves (MON-004). */
export function TestCheckout({ reference }: { reference: string }) {
  const [c, setC] = useState<{ plan: string; priceMinor: number; currency: string; period: string; status: string; kind?: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<typeof c>(`/payments/test/checkout/${reference}`).then(setC).catch((e) => setErr((e as Error).message)); }, [reference]);
  async function finish(outcome: 'pay' | 'decline') {
    try { const r = await api<{ outcome: string }>(`/payments/test/checkout/${reference}`, { method: 'POST', body: { outcome } }); setResult(r.outcome); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <div className="card" style={{ maxWidth: 480, margin: '0 auto' }}>
      <h1>Test checkout</h1>
      <p className="notice warn">This is the test payment provider. No card is needed and no money is charged.</p>
      {err && <p className="error-text" role="alert">{err}</p>}
      {c && !result && (
        <>
          <p><b>{c.plan}</b>: {new Intl.NumberFormat('en-IN', { style: 'currency', currency: c.currency }).format(c.priceMinor / 100)}{c.period ? ` a ${c.period}` : ', once'}</p>
          <div className="row">
            <button className="btn" onClick={() => finish('pay')}>Pay (test)</button>
            <button className="btn secondary" onClick={() => finish('decline')}>Decline (test)</button>
          </div>
        </>
      )}
      {result === 'paid' && (c?.kind === 'store'
        ? <p className="notice" role="status">Payment complete. It&apos;s yours. <Link href="/store/library">Go to your library</Link></p>
        : <p className="notice" role="status">Payment complete. Premium is on. <Link href="/premium">Back to Premium</Link></p>)}
      {result && result !== 'paid' && <p className="notice warn" role="status">The payment didn&apos;t go through, so nothing was charged. <Link href={c?.kind === 'store' ? '/store' : '/premium'}>Back</Link></p>}
    </div>
  );
}
