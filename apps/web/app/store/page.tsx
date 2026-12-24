import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { BuyButton } from './BuyButton';
import { money, priceText, type Product } from './store';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Store', description: 'Games and asset packs from independent developers.', alternates: await alt('/store') };
}
export const dynamic = 'force-dynamic';
interface Bundle { id: string; title: string; description: string; price_minor: number; currency: string; items: { id: string; title: string; studio: string }[] }

export default async function Page() {
  const data = await getJson<{ products: Product[]; bundles: Bundle[] }>('/store', 0).catch(() => null);
  if (!data) return <div className="stack"><h1>Store</h1><p className="notice">The store is not open yet.</p></div>;
  return (
    <div className="stack">
      <h1>Store</h1>
      <p className="notice warn">Test mode: payments use the test provider and no money is charged.</p>
      <p className="muted">Games and asset packs from independent studios. Every game is checked and reviewed before it is released. What you pay goes to the studio under its published revenue share. <Link href="/store/library">Your library</Link></p>
      {data.bundles.length > 0 && <section aria-labelledby="st-b"><h2 id="st-b">Bundles</h2>
        <ul className="grid">{data.bundles.map((b) => (
          <li key={b.id} className="card stack"><strong>{b.title}</strong>{b.description && <p className="small">{b.description}</p>}
            <ul className="small">{b.items.map((i) => <li key={i.id}><Link href={`/store/${i.id}`}>{i.title}</Link> <span className="muted">by {i.studio}</span></li>)}</ul>
            <p><b>{money(b.price_minor, b.currency)}</b> for all {b.items.length}</p><BuyButton bundleId={b.id} label={`Buy the ${b.title}`} /></li>))}</ul>
      </section>}
      <section aria-labelledby="st-p"><h2 id="st-p">Games and asset packs</h2>
        {data.products.length === 0 ? <p className="notice">Nothing in the store yet.</p> : (
          <ul className="grid">{data.products.map((p) => (
            <li key={p.id} className="card"><Link href={`/store/${p.id}`}><strong>{p.title}</strong></Link><p className="small">{p.kind === 'game' ? 'Game' : 'Asset pack'} by <Link href={`/store/studio/${p.studio_slug}`}>{p.studio_name}</Link></p><p className="small"><b>{priceText(p)}</b></p></li>))}</ul>
        )}
      </section>
    </div>
  );
}
