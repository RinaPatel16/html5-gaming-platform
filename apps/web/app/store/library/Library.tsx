'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/client-api';
import { money, type Product } from '../store';

interface Order { id: string; title: string; amount_minor: number; currency: string; status: string; test_mode: boolean; created_at: string; payment_id: string | null }
export function Library() {
  const [d, setD] = useState<{ owned: Product[]; orders: Order[] } | null>(null);
  const [err, setErr] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  useEffect(() => { void api<{ owned: Product[]; orders: Order[] }>('/me/store').then(setD).catch((e) => setErr((e as Error).message)); }, []);
  return (
    <div className="stack">
      <h1>Your library</h1>
      {err && <p className="notice">{err}</p>}
      {d && <>
        {d.owned.length === 0 ? <p className="muted">Nothing yet. <Link href="/store">Browse the store</Link></p> : (
          <ul className="grid">{d.owned.map((p) => <li key={p.id} className="card"><Link href={`/store/${p.id}`}><strong>{p.title}</strong></Link><p className="small">{p.kind === 'game' ? 'Game' : 'Asset pack'} by {p.studio_name}</p>{p.game_slug && <Link href={`/game/${p.game_slug}`}>Play</Link>}</li>)}</ul>
        )}
        <h2>Orders</h2>
        {d.orders.length === 0 ? <p className="muted">No orders.</p> : (
          <table className="table"><thead><tr><th>Item</th><th>Amount</th><th>Status</th><th>Date</th><th /></tr></thead>
            <tbody>{d.orders.map((o) => <tr key={o.id}><td>{o.title}</td><td>{money(o.amount_minor, o.currency)}{o.test_mode ? ' (test)' : ''}</td><td>{o.status}</td><td>{o.created_at.slice(0, 10)}</td><td>{o.payment_id && <button className="btn ghost small" onClick={async () => setReceipt((await api<{ text: string }>(`/me/payments/${o.payment_id}/receipt`)).text)}>Receipt</button>}</td></tr>)}</tbody></table>
        )}
        {receipt && <pre className="card" role="status" style={{ whiteSpace: 'pre-wrap' }}>{receipt}</pre>}
      </>}
    </div>
  );
}
