'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

/** Promotional banners managed in admin (DIS-011). Internal promotions only; never ads. Fetched live so changes show at once. */
export function Banners() {
  const [items, setItems] = useState<{ id: string; title: string; body: string; link: string | null }[]>([]);
  useEffect(() => { api<{ items: typeof items }>('/banners').then((r) => setItems(r.items)).catch(() => undefined); }, []);
  if (!items.length) return null;
  return (
    <div className="banner-strip" aria-label="Announcements" role="region">
      {items.map((b) => (
        <div key={b.id} className="banner">
          <div><b>{b.title}</b>{b.body && <span className="muted"> · {b.body}</span>}</div>
          {b.link && <Link className="btn small" href={b.link}>Open</Link>}
        </div>
      ))}
    </div>
  );
}
