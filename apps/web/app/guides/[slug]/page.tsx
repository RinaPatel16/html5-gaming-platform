import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GUIDES, guideFor } from '@/lib/guides';
import { BRAND, SITE_URL } from '@/lib/config';
import { alt } from '@/lib/locale-server';

export const dynamicParams = false;
export function generateStaticParams() { return GUIDES.map((g) => ({ slug: g.slug })); }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const g = guideFor((await params).slug);
  return g ? { title: g.title, description: g.summary, alternates: await alt(`/guides/${g.slug}`), openGraph: { type: 'article', title: g.title, description: g.summary } } : {};
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const g = guideFor((await params).slug);
  if (!g) notFound();
  const ld = { '@context': 'https://schema.org', '@type': 'Article', headline: g.title, description: g.summary, dateModified: g.updated, author: { '@type': 'Organization', name: BRAND }, publisher: { '@type': 'Organization', name: BRAND }, mainEntityOfPage: `${SITE_URL}/guides/${g.slug}` };
  return (
    <article className="prose">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <p className="small"><Link href="/guides">Game guides</Link></p>
      <h1>{g.title}</h1>
      <p className="muted">{g.summary} <span className="small">Updated {g.updated}.</span></p>
      {g.sections.map(([h, b]) => <section key={h}><h2>{h}</h2><p>{b}</p></section>)}
      <p><Link className="btn" href={`/game/${g.slug}`}>Play {g.game}</Link></p>
    </article>
  );
}
