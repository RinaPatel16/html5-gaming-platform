'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';
import { DailyExtras } from '@/components/DailyExtras';

interface Daily { date: string; today: string; archiveStart: string; games: { slug: string; title: string; shortDescription: string; played: boolean; myScore: number | null }[] }

function addDays(d: string, n: number) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

/** Daily challenges + Daily Game Passport stamps + archive (GAP-M03). */
export function DailyHub() {
  const [date, setDate] = useState<string | null>(null);
  const [data, setData] = useState<Daily | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { api<Daily>(`/daily${date ? `?date=${date}` : ''}`).then(setData).catch(() => setError(true)); }, [date]);
  // The heading and intro render before the data arrives, and the placeholder holds the space, so nothing jumps (PRF-002).
  const intro = (
    <>
      <h1>Daily challenges</h1>
      <p className="muted">Everyone plays the same puzzle each day (UTC). Your first run counts for the daily leaderboard; after that, keep practising as much as you like.</p>
    </>
  );
  if (error) return <>{intro}<div className="notice warn" role="alert">Daily challenges are unavailable right now.</div></>;
  if (!data) return <>{intro}<div className="skeleton" style={{ height: 640 }} aria-busy="true" aria-label="Loading daily challenges" /></>;
  const isToday = data.date === data.today;
  const stamps = data.games.filter((g) => g.played).length;
  return (
    <>
      {intro}
      <div className="card" style={{ marginBottom: 20 }}>
        <h2>Daily Game Passport · {data.date}</h2>
        <p>{stamps} of {data.games.length} stamps {isToday ? 'today' : 'on this day'}. {stamps === data.games.length && data.games.length > 0 ? '🎉 Passport complete!' : ''}</p>
        <div className="row" aria-label="Passport stamps">
          {data.games.map((g) => <span key={g.slug} className="chip" style={g.played ? undefined : { color: 'var(--muted)', background: 'transparent', borderColor: 'var(--border)' }}>{g.played ? '✅' : '⬜'} {g.title}</span>)}
        </div>
      </div>
      <DailyExtras />
      <p className="small">Looking for more? This week&apos;s and this month&apos;s challenges, quests and your streak are on <Link href="/quests">Quests and events</Link>.</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="btn secondary small" disabled={data.date <= data.archiveStart} onClick={() => setDate(addDays(data.date, -1))}>← Previous day</button>
        <label className="small">Date <input type="date" min={data.archiveStart} max={data.today} value={data.date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
        <button className="btn secondary small" disabled={isToday} onClick={() => setDate(addDays(data.date, 1))}>Next day →</button>
        {!isToday && <button className="btn ghost small" onClick={() => setDate(data.today)}>Back to today</button>}
      </div>
      <div className="grid">
        {data.games.map((g) => (
          <article key={g.slug} className="card">
            <h3>{g.title}</h3>
            <p className="small muted">{g.shortDescription}</p>
            {g.played && <p className="small">{g.myScore !== null ? <>Your daily score: <b>{g.myScore}</b></> : 'Attempt started'}</p>}
            {isToday ? (
              <Link className="btn small" href={`/game/${g.slug}?mode=${g.played ? 'practice' : 'daily'}`}>{g.played ? 'Practise again' : 'Play daily'}</Link>
            ) : (
              <span className="small muted">Archived day: replays are practice only.</span>
            )}
            <div style={{ marginTop: 8 }}><Link className="small" href={`/leaderboards?game=${g.slug}&period=daily&date=${data.date}`}>Daily ranking →</Link></div>
          </article>
        ))}
      </div>
    </>
  );
}
