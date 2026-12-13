'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

export type Banner = { id: string; title: string; body: string; link: string | null };

/**
 * Promotional banners managed in admin (DIS-011). Internal promotions only; never ads. Rendered on the server so the
 * page does not shift when they arrive (PRF-002), then refreshed live so admin changes show at once.
 */
export function Banners({ initial = [] }: { initial?: Banner[] }) {
  const [items, setItems] = useState<Banner[]>(initial);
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
