import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

export const revalidate = 30;
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Tournaments', description: 'Free score-attack tournaments with brackets and badges. No entry fees, no cash prizes.', alternates: await alt('/tournaments') };
}
interface T { slug: string; title: string; game: { title: string }; status: string; startsAt: string; registrationOpens: string; capacity: number; entrants: number }
const STATUS: Record<string, string> = { scheduled: 'Registration', running: 'In progress', finished: 'Finished' };

export default async function Page() {
  const items = await getJson<{ items: T[] }>('/tournaments', 30).then((r) => r.items).catch(() => null);
  return (
    <>
      <h1>Tournaments</h1>
      <p className="muted">Free to enter. Play in ranked mode during each round; your best confirmed score counts. Winners get a badge or frame, never money.</p>
      {!items && <p className="error-text">Tournaments are unavailable right now.</p>}
      {items && items.length === 0 && <p className="muted">No tournaments yet. Check the <Link href="/events">events calendar</Link>.</p>}
      {items && items.length > 0 && (
        <div className="grid-cards">
          {items.map((t) => (
            <Link key={t.slug} href={`/tournaments/${t.slug}`} className="card">
              <span className="badge">{STATUS[t.status] ?? t.status}</span>
              <b style={{ display: 'block', marginTop: 6 }}>{t.title}</b>
              <p className="small muted">{t.game.title} · {t.entrants}/{t.capacity} players · starts {new Date(t.startsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
