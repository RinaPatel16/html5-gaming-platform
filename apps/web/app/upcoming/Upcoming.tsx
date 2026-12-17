'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';

interface Item { slug: string; title: string; description: string; developer: string; expected: string; status: 'announced' | 'released'; gameSlug: string | null; wished: boolean }

/** Announced games and the wishlist (DIS-039). Wishlisters get a notification on launch day. */
export function Upcoming() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [player, setPlayer] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<{ items: Item[] }>('/upcoming').then((r) => setItems(r.items)).catch(() => setItems([])), []);
  useEffect(() => { getMe().then((u) => setPlayer(u?.kind === 'player')); void load(); }, [load]);
  const wish = async (i: Item) => {
    try { await api(`/wishlist/${i.slug}`, { method: 'PUT', body: { wish: !i.wished } }); setMsg(!i.wished ? `Added ${i.title}. We'll tell you when it's out.` : `Removed ${i.title} from your wishlist.`); void load(); }
    catch (e) { setMsg((e as ApiError).message); }
  };
  return (
    <>
      <h1>Coming soon</h1>
      <p className="muted">New originals we&apos;re working on. Dates are estimates. {!player && <><Link href="/register?next=/upcoming">Create a free account</Link> to add games to your wishlist.</>}</p>
      {items?.length === 0 && <p className="muted">Nothing announced right now.</p>}
      <ul className="grid-cards">
        {items?.map((i) => (
          <li key={i.slug} className="card">
            <h2 style={{ marginTop: 0 }}>{i.title}</h2>
            <p className="small muted">{i.developer} · {i.status === 'released' ? 'Out now' : `Expected ${i.expected}`}</p>
            <p className="small">{i.description}</p>
            {i.status === 'released' && i.gameSlug
              ? <Link className="btn small" href={`/game/${i.gameSlug}`}>Play now</Link>
              : player && <button className="btn ghost small" aria-pressed={i.wished} onClick={() => void wish(i)}>{i.wished ? '✓ On your wishlist' : 'Add to wishlist'}</button>}
          </li>
        ))}
      </ul>
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
