'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';
import { API_URL } from '@/lib/config';

interface Item { type: 'event' | 'tournament' | 'season' | 'challenge'; id: string; title: string; kind?: string; startsAt: string; endsAt: string; status: 'live' | 'upcoming' | 'ended'; link: string }
const TYPE: Record<string, string> = { event: 'Event', tournament: 'Tournament', season: 'Season', challenge: 'Challenge' };
const KIND: Record<string, string> = { 'community-goal': 'Community goal', festival: 'Festival', hosted: 'Live event' };
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Events calendar (OPS-004): what's on now, what's coming, and what just ended. */
export function EventsCalendar() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { api<{ items: Item[] }>('/events/calendar').then((r) => setItems(r.items)).catch(() => setError(true)); }, []);
  const groups = [['live', 'On now'], ['upcoming', 'Coming up'], ['ended', 'Recently ended']] as const;
  return (
    <>
      <h1>Events calendar</h1>
      <p className="muted">Seasons, tournaments, community goals, festivals and hosted events. Every reward is a free badge, frame or title: nothing here costs money. <a href={`${API_URL}/api/v1/events/calendar.ics`}>Add to your calendar (.ics)</a></p>
      {error && <p className="error-text" role="alert">The calendar is unavailable right now.</p>}
      {!items && !error && <div className="skeleton" style={{ height: 160 }} />}
      {items && groups.map(([k, label]) => {
        const list = items.filter((i) => i.status === k);
        return (
          <section key={k} className="section" aria-labelledby={`cal-${k}`}>
            <h2 id={`cal-${k}`}>{label}</h2>
            {list.length === 0 ? <p className="muted small">Nothing {k === 'upcoming' ? 'scheduled yet' : k === 'live' ? 'on right now' : 'in the last 30 days'}.</p> : (
              <ul className="list">
                {list.map((i) => (
                  <li key={`${i.type}-${i.id}`} className="card" style={{ marginBottom: 8 }}>
                    <span className="badge">{i.kind ? KIND[i.kind] ?? TYPE[i.type] : TYPE[i.type]}</span>{' '}
                    <Link href={i.link}><b>{i.title}</b></Link>
                    <div className="small muted">{fmt(i.startsAt)} to {fmt(i.endsAt)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <p className="small"><Link href="/tournaments">All tournaments</Link> · <Link href="/season">This season</Link> · <Link href="/rankings">Cross-game rankings</Link></p>
    </>
  );
}
