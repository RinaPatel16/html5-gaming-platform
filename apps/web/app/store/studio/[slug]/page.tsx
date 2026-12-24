import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getJson } from '@/lib/server-api';
import { priceText, THEMES, type Product } from '../../store';

export const metadata: Metadata = { title: 'Studio store' };
export const dynamic = 'force-dynamic';
/** Creator storefront (MKT-002): the studio picks one of our themes and a short tagline; no custom code. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getJson<{ slug: string; name: string; theme: string; tagline: string; products: Product[] }>(`/store/studios/${slug}`, 0).catch(() => null);
  if (!s) notFound();
  const t = THEMES[s.theme] ?? THEMES.classic!;
  return (
    <div className="stack" data-theme={s.theme}>
      <header className="card" style={{ background: t.bg, borderTop: `6px solid ${t.accent}` }}>
        <h1 style={{ margin: 0, color: t.accent }}>{s.name}</h1>
        {s.tagline && <p>{s.tagline}</p>}
        <p className="small"><Link href={`/developers/${s.slug}`}>Studio profile</Link> · <Link href="/store">Whole store</Link></p>
      </header>
      {s.products.length === 0 ? <p className="notice">Nothing for sale yet.</p> : (
        <ul className="grid">{s.products.map((p) => (
          <li key={p.id} className="card" style={{ borderLeft: `4px solid ${t.accent}` }}><Link href={`/store/${p.id}`}><strong>{p.title}</strong></Link><p className="small">{p.kind === 'game' ? 'Game' : 'Asset pack'}</p><p className="small"><b>{priceText(p)}</b></p></li>))}</ul>
      )}
    </div>
  );
}
