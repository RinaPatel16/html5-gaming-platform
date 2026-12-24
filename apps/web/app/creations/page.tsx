import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Player creations', description: 'Levels and mini games made by players, checked by our moderators.', alternates: await alt('/creations') };
}
export const dynamic = 'force-dynamic';
interface Item { id: string; kind: 'level' | 'mini'; title: string; author: string; plays: number; template: string | null }
const KIND = (c: Item) => (c.kind === 'level' ? 'Prism Breaker level' : c.template === 'quiz' ? 'Quiz' : 'Catch game');

export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string; sort?: string }> }) {
  const sp = await searchParams;
  const kind = sp.kind === 'level' || sp.kind === 'mini' ? sp.kind : undefined;
  const sort = sp.sort === 'popular' ? 'popular' : 'new';
  const items = await getJson<{ items: Item[] }>(`/creations?sort=${sort}${kind ? `&kind=${kind}` : ''}`, 0).then((r) => r.items).catch(() => []);
  const href = (k?: string, s = sort) => `/creations?sort=${s}${k ? `&kind=${k}` : ''}`;
  return (
    <div className="stack">
      <h1>Player creations</h1>
      <p className="muted">Levels and mini games made by players. A moderator checks each one before it appears here. They are just for fun: not ranked and no rewards. <Link href="/create">Make your own</Link>.</p>
      <nav className="row" aria-label="Filter creations">
        <Link className={`chip ${!kind ? 'active' : ''}`} href={href()}>All</Link>
        <Link className={`chip ${kind === 'level' ? 'active' : ''}`} href={href('level')}>Levels</Link>
        <Link className={`chip ${kind === 'mini' ? 'active' : ''}`} href={href('mini')}>Mini games</Link>
        <Link className={`chip ${sort === 'popular' ? 'active' : ''}`} href={href(kind, sort === 'popular' ? 'new' : 'popular')}>{sort === 'popular' ? 'Most played' : 'Newest'}</Link>
      </nav>
      {items.length === 0 ? <p className="notice">Nothing here yet. Be the first!</p> : (
        <ul className="grid">{items.map((c) => (
          <li key={c.id} className="card"><Link href={`/creations/${c.id}`}><strong>{c.title}</strong></Link><p className="small">{KIND(c)} by {c.author}</p><p className="small muted">{c.plays} plays</p></li>
        ))}</ul>
      )}
    </div>
  );
}
