import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { GameCard } from '@/lib/types';
import { BRAND } from '@/lib/config';
import { guideFor } from '@/lib/guides';
import { alt } from '@/lib/locale-server';

export const revalidate = 3600;
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Press kit', description: `Facts, games and images for writing about ${BRAND}.`, alternates: await alt('/press') };
}

const VERIFY: Record<string, string> = { replay: 'every run is replayed on our server', plausibility: 'checked for plausible results' };

/** Press kit (SEO-006). Only facts that are true today; the games list is read live from the catalogue. */
export default async function Page() {
  const games = await getJson<{ items: GameCard[] }>('/games?limit=100&sort=title', 3600).then((r) => r.items.filter((g) => g.source === 'original')).catch(() => [] as GameCard[]);
  return (
    <article className="stack">
      <h1>Press kit</h1>
      <section className="card prose">
        <h2>About {BRAND}</h2>
        <p>{BRAND} is a website of quick, original browser games that start in seconds on a phone or a laptop, with no download and no sign-up needed. Every game is made by our own studio.</p>
        <p>What makes it different: leaderboards only count scores our server can check, there is a daily challenge that is the same for everyone, and a Lite Mode for slow connections. There is no real-money play, no betting, no loot boxes and no chat with strangers.</p>
        <p className="small muted">{BRAND} is a working name while trademark checks are done. It is currently in development and not yet public.</p>
      </section>
      <section aria-labelledby="press-games">
        <h2 id="press-games">The games ({games.length})</h2>
        <ul className="grid" style={{ listStyle: 'none', padding: 0 }}>
          {games.map((g) => (
            <li key={g.slug} className="card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.thumbnailUrl} alt={`${g.title} thumbnail`} width={160} height={120} style={{ width: '100%', height: 'auto', borderRadius: 8 }} />
              <h3 style={{ fontSize: 16 }}><Link href={`/game/${g.slug}`}>{g.title}</Link></h3>
              <p className="small">{g.shortDescription}</p>
              <p className="small muted">About {g.sessionMinutes} min · scores: {VERIFY[g.verification] ?? 'not ranked'}{guideFor(g.slug) ? <> · <Link href={`/guides/${g.slug}`}>guide</Link></> : null}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="card prose">
        <h2>Images and logo</h2>
        <p>Game thumbnails and screenshots on this site are our own work. You may use them to write about {BRAND}. The logo is available as <a href="/icon.svg">SVG</a>.</p>
        <h2>Contact</h2>
        <p>Use the <Link href="/support">support page</Link> and choose “Something else”. We reply to every request.</p>
      </section>
    </article>
  );
}
