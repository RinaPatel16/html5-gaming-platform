'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Live {
  events: { slug: string; title: string; kind: string; endsAt: string; hostPhase?: string; game: { title: string } | null }[];
  tournaments: { slug: string; title: string; status: string; gameTitle: string }[];
  season: { id: string; title: string; theme: string; endsAt: string; myPoints: number | null; nextTier: { tier: number; points: number } | null } | null;
}
const KIND: Record<string, string> = { 'community-goal': 'Community goal', festival: 'Festival', hosted: 'Live event' };
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400_000));

/** Home page: live events (DIS-018) and the current season (DIS-023). Hidden when nothing is on. */
export function LiveNow() {
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => { api<Live>('/events/live').then(setLive).catch(() => setLive(null)); }, []);
  if (!live || (!live.season && !live.events.length && !live.tournaments.length)) return null;
  const s = live.season;
  return (
    <section className="section" aria-labelledby="live-now">
      <div className="section-head"><h2 id="live-now">Live now</h2><Link href="/events" className="small">Events calendar</Link></div>
      <div className="grid-cards">
        {s && (
          <Link href="/season" className="card" data-testid="season-card">
            <b>{s.title}</b>
            <p className="small muted">{s.theme} {daysLeft(s.endsAt)} days left.</p>
            {s.myPoints !== null && <p className="small">{s.myPoints} season points{s.nextTier ? `, ${s.nextTier.points - s.myPoints} to tier ${s.nextTier.tier}` : ', every tier reached'}</p>}
          </Link>
        )}
        {live.events.map((e) => (
          <Link key={e.slug} href={`/events/${e.slug}`} className="card">
            <span className="badge">{KIND[e.kind] ?? 'Event'}{e.hostPhase === 'live' ? ' · on air' : ''}</span>
            <b style={{ display: 'block', marginTop: 6 }}>{e.title}</b>
            <p className="small muted">{e.game ? `${e.game.title} · ` : ''}{daysLeft(e.endsAt)} days left</p>
          </Link>
        ))}
        {live.tournaments.map((t) => (
          <Link key={t.slug} href={`/tournaments/${t.slug}`} className="card">
            <span className="badge">Tournament · {t.status === 'running' ? 'in progress' : 'registration open'}</span>
            <b style={{ display: 'block', marginTop: 6 }}>{t.title}</b>
            <p className="small muted">{t.gameTitle}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
