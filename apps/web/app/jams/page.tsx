import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Game jams', description: 'Make a small game on a theme, then play and rate the entries. Prizes are recognition only.', alternates: await alt('/jams') };
}
export const dynamic = 'force-dynamic';
const PHASE: Record<string, string> = { upcoming: 'Starts soon', submissions: 'Taking entries', voting: 'Voting open', results: 'Results' };
export default async function Page() {
  const items = await getJson<{ items: { slug: string; title: string; theme: string; phase: string; entries: number; submit_until: string }[] }>('/jams', 0).then((r) => r.items).catch(() => []);
  return (
    <div className="stack">
      <h1>Game jams</h1>
      <p className="muted">Developers make a small game on a theme in a set time. Players who play an entry to the end can rate it. Winners are featured; there are no cash prizes.</p>
      {items.length === 0 ? <p className="notice">No jams yet.</p> : <ul className="grid">{items.map((j) => <li key={j.slug} className="card"><Link href={`/jams/${j.slug}`}><strong>{j.title}</strong></Link><p className="small">Theme: {j.theme}</p><p className="small muted">{PHASE[j.phase]} · {j.entries} entries</p></li>)}</ul>}
    </div>
  );
}
