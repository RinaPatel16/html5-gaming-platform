import type { Metadata } from 'next';
import Link from 'next/link';
import { GameBrowser, type Search } from '@/components/GameBrowser';
import { getJson } from '@/lib/server-api';

// Search result pages are not indexed (thin/duplicate content).
export const metadata: Metadata = { title: 'Search', robots: { index: false, follow: true } };

interface Parsed { filters: Record<string, string>; chips: { key: string; value: string; label: string; from: string }[]; rest: string; confidence: 'none' | 'some' | 'all' }

export default async function SearchPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : '';
  // SRC-012: plain-language searches become filters, shown as chips. "Search the exact words" turns this off.
  let parsed: Parsed | null = null;
  if (q && sp.exact !== '1' && sp.offset === undefined) {
    try { parsed = await getJson<Parsed>(`/search/parse?q=${encodeURIComponent(q)}`, 300); } catch { parsed = null; }
  }
  const applied = parsed?.chips.filter((c) => c.key === 'accessibility' || sp[c.key] === undefined) ?? [];
  const effective: Search = applied.length ? { ...sp, ...Object.fromEntries(applied.map((c) => [c.key, parsed!.filters[c.key]!])), q: parsed!.rest || undefined } : sp;
  const without = (key: string, value: string) => {
    const n = new URLSearchParams();
    for (const c of applied) if (!(c.key === key && c.value === value)) {
      if (c.key === 'accessibility') { const prev = n.get('accessibility'); n.set('accessibility', prev ? `${prev},${c.value}` : c.value); } else n.set(c.key, c.value);
    }
    if (parsed?.rest) n.set('q', parsed.rest);
    return `/search?${n}`;
  };
  return (
    <>
      <h1>{q ? <>Results for “{q}”</> : 'Search'}</h1>
      {applied.length > 0 && (
        <div className="card stack" data-testid="understood-as" style={{ padding: 12 }}>
          <p className="small" style={{ margin: 0 }}><b>We read this as:</b> {applied.map((c) => (
            <span key={c.key + c.value} className="chip" style={{ marginInlineEnd: 6 }} title={`From “${c.from}”`}>
              {c.label} <Link href={without(c.key, c.value)} aria-label={`Remove ${c.label}`}>×</Link>
            </span>
          ))}{parsed?.rest && <> and the words “{parsed.rest}”</>}</p>
          <p className="small muted" style={{ margin: 0 }}>Filters come from the words you typed and the games&apos; own details, nothing else. <Link href={`/search?q=${encodeURIComponent(q)}&exact=1`}>Search the exact words instead</Link></p>
        </div>
      )}
      <GameBrowser searchParams={effective} basePath="/search" />
    </>
  );
}
