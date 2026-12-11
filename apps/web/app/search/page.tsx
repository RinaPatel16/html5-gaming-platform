import type { Metadata } from 'next';
import { GameBrowser, type Search } from '@/components/GameBrowser';

// Search result pages are not indexed (thin/duplicate content).
export const metadata: Metadata = { title: 'Search', robots: { index: false, follow: true } };

export default async function SearchPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : '';
  return (
    <>
      <h1>{q ? <>Results for “{q}”</> : 'Search'}</h1>
      <GameBrowser searchParams={sp} basePath="/search" />
    </>
  );
}
