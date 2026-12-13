'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Quest { id: string; period: 'daily' | 'weekly' | 'monthly'; title: string; progress: number; target: number; complete: boolean; claimed: boolean; xpReward: number; endsAt: string }
interface Featured { id: string; name: string; description: string; game_slug: string | null; unlocked: boolean; bonusXp: number }
interface Streak { current: number; best: number; playedToday: boolean; graceUsed: boolean; visitRewardClaimed: boolean; visitXp: number }
interface EventBoard { period: 'weekly' | 'monthly'; startsOn: string; endsAt: string; game: { slug: string; title: string; shortDescription: string }; myBest: number | null; myAttempts: number; entries: { rank: number; name: string; score: number; isMe: boolean }[]; rules: string }
interface Referral { code: string; path: string; joined: number; rewarded: number; rules: { xp: number; gamesNeeded: number; monthlyCap: number } }

const PERIOD_LABEL = { daily: 'Today', weekly: 'This week', monthly: 'This month' } as const;

function timeLeft(iso: string) {
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return 'ending now';
  const h = Math.floor(ms / 3600_000);
  return h >= 48 ? `${Math.floor(h / 24)} days left` : h >= 1 ? `${h} h left` : `${Math.max(1, Math.round(ms / 60_000))} min left`;
}

/** Quests (GAM-006), streak + visit reward (GAM-005), featured achievement (GAM-008), events (TRN-003), invites (GAM-010). */
export function QuestsHub() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [quests, setQuests] = useState<Quest[] | null>(null);
  const [featured, setFeatured] = useState<Featured | null>(null);
  const [streak, setStreak] = useState<Streak | null>(null);
  const [events, setEvents] = useState<{ weekly: EventBoard; monthly: EventBoard } | null>(null);
  const [referral, setReferral] = useState<Referral | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const u = await getMe();
    setMe(u);
    api<{ weekly: EventBoard; monthly: EventBoard }>('/events').then(setEvents).catch(() => setEvents(null));
    if (!u) return;
    api<{ quests: Quest[]; featuredAchievement: Featured | null }>('/me/quests').then((r) => { setQuests(r.quests); setFeatured(r.featuredAchievement); }).catch(() => setQuests([]));
    api<Streak>('/me/streak').then(setStreak).catch(() => undefined);
    if (u.kind === 'player') api<Referral>('/me/referral').then(setReferral).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function claim(q: Quest) {
    try {
      const r = await api<{ xpAwarded: number }>(`/me/quests/${q.id}/claim`, { method: 'POST', body: {} });
      setMsg(r.xpAwarded ? `Quest claimed: +${r.xpAwarded} XP` : 'Already claimed.');
      load();
    } catch (e) { setMsg((e as ApiError).message); }
  }

  async function copyInvite() {
    if (!referral) return;
    const url = `${window.location.origin}${referral.path}`;
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); window.prompt('Copy your invite link', url); }
  }

  return (
    <>
      <h1>Quests and events</h1>
      <p className="muted">Optional goals that reward XP. XP has no cash value and nothing is ever taken away if you miss a day.</p>
      {msg && <div className="notice" role="status">{msg}</div>}

      {me === null && <div className="notice">Play any game to start tracking quests. No account needed. <Link href="/games">Browse games</Link></div>}

      {streak && (
        <section className="card" style={{ marginBottom: 20 }} data-testid="streak">
          <h2>Play streak</h2>
          <p style={{ margin: 0 }}><b style={{ fontSize: '1.6rem' }}>{streak.current}</b> day{streak.current === 1 ? '' : 's'} in a row · best {streak.best}</p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {streak.playedToday ? (streak.visitRewardClaimed ? `Today's visit reward (+${streak.visitXp} XP) collected.` : 'Played today.') : `Finish any game today for +${streak.visitXp} XP.`}
            {' '}One missed day a week is forgiven{streak.graceUsed ? ' (used this week)' : ''}. Streaks are just for fun: missing one never costs you anything.
          </p>
        </section>
      )}

      {featured && (
        <section className="card" style={{ marginBottom: 20 }} data-testid="featured-achievement">
          <h2>Today&apos;s featured achievement</h2>
          <p style={{ margin: 0 }}>🌟 <b>{featured.name}</b>: {featured.description}</p>
          <p className="small muted" style={{ marginBottom: 0 }}>{featured.unlocked ? 'You already have this one. A new achievement is featured tomorrow.' : `Unlock it today for +${featured.bonusXp} bonus XP.`}
            {featured.game_slug && !featured.unlocked && <> <Link href={`/game/${featured.game_slug}`}>Play now →</Link></>}</p>
        </section>
      )}

      {quests && quests.length > 0 && (['daily', 'weekly', 'monthly'] as const).map((period) => (
        <section key={period} style={{ marginBottom: 20 }} aria-labelledby={`q-${period}`}>
          <h2 id={`q-${period}`}>{PERIOD_LABEL[period]} <span className="small muted">· {timeLeft(quests.find((q) => q.period === period)?.endsAt ?? '')}</span></h2>
          <div className="grid">
            {quests.filter((q) => q.period === period).map((q) => (
              <article key={q.id} className="card" data-testid={`quest-${q.id}`}>
                <h3 style={{ marginTop: 0 }}>{q.title}</h3>
                <div className="progress" role="progressbar" aria-label={`${q.title} progress`} aria-valuemin={0} aria-valuemax={q.target} aria-valuenow={q.progress}><i style={{ width: `${(q.progress / q.target) * 100}%` }} /></div>
                <p className="small">{q.progress} / {q.target} · {q.xpReward} XP</p>
                {q.claimed ? <span className="chip">✅ Claimed</span>
                  : q.complete ? <button className="btn small" onClick={() => claim(q)}>Claim {q.xpReward} XP</button>
                    : <span className="small muted">Keep playing</span>}
              </article>
            ))}
          </div>
        </section>
      ))}

      {events && (
        <section style={{ marginBottom: 20 }}>
          <h2>Events</h2>
          <div className="grid">
            {([events.weekly, events.monthly]).map((ev) => (
              <article key={ev.period} className="card" data-testid={`event-${ev.period}`}>
                <h3 style={{ marginTop: 0 }}>{ev.period === 'weekly' ? 'Weekly challenge' : 'Monthly challenge'}: {ev.game.title}</h3>
                <p className="small muted">{ev.rules} {timeLeft(ev.endsAt)}.</p>
                {ev.myBest !== null && <p className="small">Your best: <b>{ev.myBest}</b> ({ev.myAttempts} attempt{ev.myAttempts === 1 ? '' : 's'})</p>}
                <Link className="btn small" href={`/game/${ev.game.slug}?mode=${ev.period}`}>Play the {ev.period} challenge</Link>
                {ev.entries.length > 0 ? (
                  <ol className="small" style={{ marginTop: 12 }}>
                    {ev.entries.slice(0, 10).map((e) => <li key={e.rank} style={e.isMe ? { fontWeight: 700 } : undefined}>{e.name}: {e.score}{e.isMe ? ' (you)' : ''}</li>)}
                  </ol>
                ) : <p className="small muted">No confirmed scores yet. Be the first.</p>}
              </article>
            ))}
          </div>
        </section>
      )}

      {me?.kind === 'player' && referral && (
        <section className="card" data-testid="referral">
          <h2>Invite friends</h2>
          <p className="small">When a friend creates an account with your link and finishes {referral.rules.gamesNeeded} confirmed games, you get {referral.rules.xp} XP (up to {referral.rules.monthlyCap} friends a month).</p>
          <div className="row"><code>{referral.path}</code><button className="btn small secondary" onClick={copyInvite}>{copied ? 'Copied' : 'Copy invite link'}</button></div>
          <p className="small muted" style={{ marginBottom: 0 }}>{referral.joined} joined · {referral.rewarded} rewarded</p>
        </section>
      )}
      {me?.kind === 'guest' && <p className="small muted"><Link href="/register">Create an account</Link> to invite friends and keep your progress on every device.</p>}
    </>
  );
}
