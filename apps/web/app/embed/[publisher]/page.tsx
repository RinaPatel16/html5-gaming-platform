import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BRAND } from '@/lib/config';
import { embedConfig } from '@/lib/embed';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Embeddable collection (MKT-007): the games a partner offers, shown inside the partner's own page. */
export default async function EmbedCollection({ params }: { params: Promise<{ publisher: string }> }) {
  const cfg = await embedConfig((await params).publisher);
  if (!cfg) notFound();
  return (
    <div className="embed stack">
      <h1 className="sr-only">Games from {BRAND}</h1>
      <div className="grid">
        {cfg.games.map((g) => (
          <a key={g.slug} className="card" href={`/embed/${cfg.publisher.slug}/${g.slug}`}>
            <img src={g.thumbnailUrl} alt="" width={320} height={180} style={{ width: '100%', height: 'auto', borderRadius: 8 }} />
            <strong>{g.title}</strong>
            <span className="small muted">{g.shortDescription}</span>
          </a>
        ))}
      </div>
      <p className="small muted">Games by <a href="/" target="_blank" rel="noopener">{BRAND}</a>{cfg.publisher.sandbox ? ' · sandbox' : ''}</p>
    </div>
  );
}
