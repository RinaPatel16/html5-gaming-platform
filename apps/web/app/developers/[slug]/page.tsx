import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

interface Profile { slug: string; displayName: string; bio: string; website: string | null; verified: boolean; since: string; games: { slug: string; title: string; thumbnailUrl: string; shortDescription: string }[] }
async function load(slug: string) { try { return await getJson<Profile>(`/developers/${encodeURIComponent(slug)}`, 0); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; } }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await load((await params).slug);
  return { title: `${p.displayName} (developer)`, description: p.bio || `Games by ${p.displayName}.`, alternates: await alt(`/developers/${p.slug}`) };
}
/** Public developer profile (DEV-001): name, verification badge and published games. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const p = await load((await params).slug);
  const cols = await getJson<{ items: { slug: string; title: string; description: string; games: number }[] }>(`/developers/${encodeURIComponent(p.slug)}/collections`, 0).then((r) => r.items).catch(() => []);
  return (
    <div className="stack">
      <h1>{p.displayName} {p.verified && <span className="badge" title="Identity checked by staff">Verified developer</span>}</h1>
      {p.bio && <p>{p.bio}</p>}
      {p.website && <p className="small"><a href={p.website} rel="nofollow noopener" target="_blank">{p.website}</a></p>}
      <h2>Games</h2>
      {p.games.length === 0 ? <p className="muted">No published games yet.</p> : (
        <ul className="grid">{p.games.map((g) => <li key={g.slug} className="card"><Link href={`/game/${g.slug}`}><strong>{g.title}</strong></Link><p className="small muted">{g.shortDescription}</p></li>)}</ul>
      )}
      {cols.length > 0 && <>
        <h2>Collections</h2>
        <ul>{cols.map((c) => <li key={c.slug}><Link href={`/developers/${p.slug}/c/${c.slug}`}>{c.title}</Link> <span className="small muted">({c.games} games)</span>{c.description && <span className="small"> · {c.description}</span>}</li>)}</ul>
      </>}
    </div>
  );
}
