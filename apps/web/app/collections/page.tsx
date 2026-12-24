import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

export const revalidate = 60;
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Collections', description: 'Editor picks and hand-made playlists of browser games.', alternates: await alt('/collections') };
}

export default async function Page() {
  let items: { slug: string; title: string; description: string; kind: string; games: number }[] = [];
  try { items = (await getJson<{ items: typeof items }>('/collections', 60)).items; } catch { /* shown as empty */ }
  return (
    <>
      <h1>Collections</h1>
      <p className="muted">Playlists put together by our team.</p>
      {items.length === 0 ? <div className="notice">No collections yet.</div> : (
        <div className="grid">
          {items.map((c) => (
            <article key={c.slug} className="card">
              <h2 style={{ marginTop: 0 }}><Link href={`/collections/${c.slug}`}>{c.title}</Link></h2>
              <p className="small muted">{c.description}</p>
              <p className="small">{c.games} game{c.games === 1 ? '' : 's'}{c.kind === 'editor-picks' ? ' · Editor picks' : ''}</p>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
