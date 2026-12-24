import type { Metadata } from 'next';
import Link from 'next/link';
import { GUIDES } from '@/lib/guides';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Game guides', description: 'How to play every Joyloop original, with scoring rules and tips.', alternates: await alt('/guides') };
}

export default function Page() {
  return (
    <div className="stack">
      <h1>Game guides</h1>
      <p className="muted">How each of our games works, how scores are counted, and a few tips. Written by the people who made the games.</p>
      <ul className="grid" style={{ listStyle: 'none', padding: 0 }}>
        {GUIDES.map((g) => (
          <li key={g.slug} className="card"><h2 style={{ fontSize: 18 }}><Link href={`/guides/${g.slug}`}>{g.title}</Link></h2><p className="small muted">{g.summary}</p></li>
        ))}
      </ul>
      <p><Link href="/newsletter">Get new guides by email</Link></p>
    </div>
  );
}
