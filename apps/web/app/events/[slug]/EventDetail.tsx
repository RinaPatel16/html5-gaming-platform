'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, ensureUser } from '@/lib/client-api';

interface Ev {
  sponsor?: { name: string; label: string } | null;
  slug: string; title: string; description: string; kind: 'community-goal' | 'festival' | 'hosted'; startsAt: string; endsAt: string; status: 'live' | 'upcoming' | 'ended';
  game: { slug: string; title: string } | null; rewardItem: { id: string; name: string; kind: string; style: string } | null;
  goal?: { metric: 'finishes' | 'score'; target: number; progress: number; percent: number; contributors: number; complete: boolean; myContribution: number };
  board?: { rank: number; name: string; score: number; isMe: boolean }[];
  claimable?: boolean; claimed?: boolean;
  host?: { phase: 'scheduled' | 'live' | 'paused' | 'ended'; message: string; spotlight: string | null; updatedAt: string | null }; attending?: number; rsvp?: boolean;
}
const PHASE = { scheduled: 'Not started yet', live: 'On air now', paused: 'Short break', ended: 'Finished' } as const;
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** One event: community goal progress (TRN-006), festival board, or a hosted event with live host updates (SOC-020). */
export function EventDetail({ slug }: { slug: string }) {
  const [ev, setEv] = useState<Ev | null>(null);
  const [missing, setMissing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<Ev>(`/live-events/${slug}`).then(setEv).catch((e) => { if ((e as ApiError).status === 404) setMissing(true); }), [slug]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000); // hosted events update while you watch
    return () => clearInterval(t);
  }, [load]);
  if (missing) return <><h1>Event not found</h1><p><Link href="/events">See the events calendar</Link></p></>;
  if (!ev) return <div className="skeleton" style={{ height: 200 }} />;
  async function claim() {
    try { await ensureUser(); const r = await api<{ granted: boolean }>(`/live-events/${slug}/claim`, { method: 'POST', body: {} }); setMsg(r.granted ? `Collected: ${ev!.rewardItem?.name}. Wear it from your profile.` : 'Already collected.'); load(); }
    catch (e) { setMsg((e as ApiError).message); }
  }
  async function rsvp(attending: boolean) {
    try { await ensureUser(); await api(`/live-events/${slug}/rsvp`, { method: 'POST', body: { attending } }); load(); }
    catch (e) { setMsg((e as ApiError).message); }
  }
  const unit = ev.goal?.metric === 'score' ? 'points' : 'finished runs';
  return (
    <>
      <p className="small"><Link href="/events">← Events calendar</Link></p>
      <h1>{ev.title}</h1>
      {ev.sponsor && <p><span className="badge" data-testid="sponsor" title="This event is paid for by a sponsor. Rewards are never cash.">{ev.sponsor.label}</span></p>}
      <p className="muted">{fmt(ev.startsAt)} to {fmt(ev.endsAt)} · {ev.status === 'live' ? 'On now' : ev.status === 'upcoming' ? 'Coming up' : 'Ended'}</p>
      {ev.description && <p>{ev.description}</p>}
      {ev.game && <p><Link className="btn" href={`/game/${ev.game.slug}`}>▶ Play {ev.game.title}</Link></p>}
      {ev.goal && (
        <section className="card" aria-labelledby="goal-h">
          <h2 id="goal-h">Community goal</h2>
          <p><b>{ev.goal.progress.toLocaleString()}</b> of {ev.goal.target.toLocaleString()} {unit} · {ev.goal.contributors} players helping</p>
          <div className="progress wide" role="progressbar" aria-label="Community progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ev.goal.percent}><i style={{ width: `${ev.goal.percent}%` }} /></div>
          <p className="small">You've added {ev.goal.myContribution.toLocaleString()} {unit}. Runs count when they finish without hints, outside practice.</p>
          {ev.goal.complete && <p className="notice ok">Goal reached. Thank you, everyone!</p>}
        </section>
      )}
      {ev.board && (
        <section className="card" aria-labelledby="fest-h">
          <h2 id="fest-h">Festival board</h2>
          {ev.board.length === 0 ? <p className="muted">No scores yet.</p> : (
            <table className="table"><thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col" style={{ textAlign: 'right' }}>Score</th></tr></thead>
              <tbody>{ev.board.map((e) => <tr key={e.rank} className={e.isMe ? 'me' : ''}><td>{e.rank}</td><td>{e.name}{e.isMe && ' (you)'}</td><td style={{ textAlign: 'right' }}>{e.score}</td></tr>)}</tbody></table>
          )}
        </section>
      )}
      {ev.host && (
        <section className="card" aria-labelledby="host-h">
          <h2 id="host-h">Live from the host</h2>
          <p role="status"><span className="badge">{PHASE[ev.host.phase]}</span></p>
          {ev.host.message && <blockquote>{ev.host.message}</blockquote>}
          {ev.host.spotlight && <p>Now playing: <Link href={`/game/${ev.host.spotlight}`}>{ev.host.spotlight.replace(/-/g, ' ')}</Link></p>}
          <p className="small muted">{ev.attending} going.</p>
          {ev.status !== 'ended' && ev.host.phase !== 'ended' && (ev.rsvp
            ? <button className="btn secondary" onClick={() => rsvp(false)}>I can't make it</button>
            : <button className="btn" onClick={() => rsvp(true)}>I'll be there</button>)}
        </section>
      )}
      {ev.rewardItem && (ev.kind === 'community-goal' || ev.kind === 'festival') && (
        <section className="card">
          <h2>Reward</h2>
          <p><span className="swatch" style={{ background: ev.rewardItem.style || undefined }} aria-hidden /> {ev.rewardItem.name} ({ev.rewardItem.kind}). Free, for everyone who {ev.kind === 'festival' ? 'finishes a run during the festival' : 'helps reach the goal'}.</p>
          {ev.claimed ? <p className="small">You have this.</p> : <button className="btn" disabled={!ev.claimable} onClick={claim}>Collect reward</button>}
        </section>
      )}
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
