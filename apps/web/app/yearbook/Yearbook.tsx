'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

interface Book { optIn: boolean; year: number; runs?: number; minutes?: number; games?: number; daysPlayed?: number; longestStreak?: number; busiestMonth?: string | null; achievements?: number; top?: { slug: string; title: string; runs: number; best: number | null }[] }

/** INN-002 Gaming Yearbook: a look back at your year, only if you turn it on. Nothing is shared unless you copy it. */
export function Yearbook() {
  const [book, setBook] = useState<Book | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => api<Book>('/me/yearbook').then(setBook).catch(() => undefined), []);
  useEffect(() => { void getMe().then((u) => { setSignedIn(u?.kind === 'player'); if (u?.kind === 'player') void load(); }); }, [load]);
  const toggle = async (optIn: boolean) => { await api('/me/yearbook', { method: 'PUT', body: { optIn } }); await load(); };
  if (signedIn === false) return <div className="card stack"><h1>Your gaming yearbook</h1><p><Link href="/login?next=/yearbook">Sign in</Link> to see your year in games.</p></div>;
  if (!book) return <p>Loading…</p>;
  if (!book.optIn) return (
    <div className="card stack" data-testid="yearbook">
      <h1>Your gaming yearbook</h1>
      <p>A look back at your year: games played, time spent, your favourites and best scores. It is off until you turn it on, it only uses your own play on Joyloop, and nobody else sees it.</p>
      <button className="btn" onClick={() => toggle(true)}>Turn on my yearbook</button>
    </div>
  );
  const text = `My ${book.year} on Joyloop: ${book.runs} games played over ${book.daysPlayed} days. Favourite: ${book.top?.[0]?.title ?? 'none yet'}.`;
  return (
    <div className="stack" data-testid="yearbook">
      <h1>Your {book.year} in games</h1>
      <div className="grid">
        <div className="card"><div className="small muted">Games played</div><div style={{ fontSize: '2rem', fontWeight: 800 }}>{book.runs}</div></div>
        <div className="card"><div className="small muted">Minutes</div><div style={{ fontSize: '2rem', fontWeight: 800 }}>{book.minutes}</div></div>
        <div className="card"><div className="small muted">Different games</div><div style={{ fontSize: '2rem', fontWeight: 800 }}>{book.games}</div></div>
        <div className="card"><div className="small muted">Longest daily streak</div><div style={{ fontSize: '2rem', fontWeight: 800 }}>{book.longestStreak} days</div></div>
      </div>
      <section className="card stack">
        <h2>Your favourites</h2>
        {book.top?.length ? <ol>{book.top.map((g) => <li key={g.slug}><Link href={`/game/${g.slug}`}>{g.title}</Link>: {g.runs} runs{g.best !== null ? `, best ${g.best}` : ''}</li>)}</ol> : <p className="muted">No games yet this year.</p>}
        {book.busiestMonth && <p>Your busiest month was <b>{book.busiestMonth}</b>. You unlocked {book.achievements} achievements.</p>}
      </section>
      <div className="row">
        <button className="btn secondary small" onClick={() => { void navigator.clipboard?.writeText(text); setCopied(true); }}>Copy a summary to share</button>
        {copied && <span role="status" className="small">Copied: “{text}”</span>}
        <button className="btn ghost small" onClick={() => toggle(false)}>Turn off my yearbook</button>
      </div>
    </div>
  );
}
