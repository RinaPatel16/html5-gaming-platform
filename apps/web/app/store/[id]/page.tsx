import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getJson } from '@/lib/server-api';
import { BuyButton } from '../BuyButton';
import { priceText, THEMES, type Product } from '../store';
import { OwnedBox } from './OwnedBox';

export const metadata: Metadata = { title: 'Store item' };
export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await getJson<Product>(`/store/products/${id}`, 0).catch(() => null);
  if (!p) notFound();
  const t = THEMES[p.store_theme] ?? THEMES.classic!;
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <p className="small"><Link href="/store">Store</Link> · <Link href={`/store/studio/${p.studio_slug}`}>{p.studio_name}</Link></p>
      <section className="card stack" style={{ background: t.bg, borderTop: `4px solid ${t.accent}` }}>
        <h1 style={{ margin: 0 }}>{p.title}</h1>
        <p className="muted">{p.kind === 'game' ? 'Game' : 'Asset pack'} by {p.studio_name}</p>
        <p>{p.description}</p>
        {p.kind === 'asset-pack' && <><h2>What you may do with it</h2><p>{p.licence}</p></>}
        {p.game_slug && <p><Link href={`/game/${p.game_slug}`}>Open the game page</Link></p>}
        <p><b>{priceText(p)}</b></p>
        <p className="notice warn small">Test mode: no money is charged.</p>
        <OwnedBox id={p.id} kind={p.kind} gameSlug={p.game_slug}>
          <BuyButton productId={p.id} label={p.pricing === 'pwyw' && p.price_minor === 0 ? 'Get it' : 'Buy'} pwyw={p.pricing === 'pwyw' ? { minMinor: p.price_minor, suggestedMinor: p.suggested_minor, currency: p.currency } : undefined} />
        </OwnedBox>
      </section>
    </div>
  );
}
