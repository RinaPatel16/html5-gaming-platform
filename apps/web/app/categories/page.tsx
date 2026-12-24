import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { Category } from '@/lib/types';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'All categories', alternates: await alt('/categories') };
}
export const revalidate = 300;

export default async function Categories() {
  const { items } = await getJson<{ items: Category[] }>('/categories', 300);
  const withGames = items.filter((c) => c.gameCount > 0);
  const upcoming = items.filter((c) => c.gameCount === 0);
  return (
    <>
      <h1>Categories</h1>
      <div className="chips" style={{ marginBottom: 24 }}>
        {withGames.map((c) => <Link key={c.slug} className="chip" href={`/category/${c.slug}`}>{c.name} <span className="muted">({c.gameCount})</span></Link>)}
      </div>
      <h2>Coming soon</h2>
      <p className="muted">We only list a category once it has games we&apos;re proud of.</p>
      <div className="chips">{upcoming.map((c) => <span key={c.slug} className="chip" aria-disabled="true" style={{ color: 'var(--muted)', background: 'transparent', borderColor: 'var(--border)' }}>{c.name}</span>)}</div>
    </>
  );
}
