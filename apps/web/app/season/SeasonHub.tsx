'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';

interface Item { id: string; kind: string; name: string; style: string }
interface Season {
  id: string; title: string; theme: string; startsAt: string; endsAt: string; claimUntil: string; myPoints: number; rules: string;
  tiers: { tier: number; points: number; item: Item | null; reached: boolean; claimed: boolean }[];
  challenges: { id: string; title: string; points: number; progress: number; target: number; complete: boolean; claimed: boolean }[];
}
interface Resp { current: Season | null; next: { title: string; startsAt: string } | null; past: { id: string; title: string }[] }

/** Seasons (GAM-011): free reward track and seasonal challenges (TRN-009). */
export function SeasonHub() {
  const [data, setData] = useState<Resp | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { getMe().then((u) => setSignedIn(!!u)); api<Resp>('/season').then(setData).catch(() => setData({ current: null, next: null, past: [] })); }, []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;
  const s = data.current;
  if (!s) return <><h1>Seasons</h1><p>No season is running right now.{data.next && ` ${data.next.title} starts ${new Date(data.next.startsAt).toLocaleDateString()}.`}</p></>;
  async function claim(body: { tier: number } | { challenge: string }) {
    try {
      const r = await api<{ granted: string | number }>(`/seasons/${s!.id}/claim`, { method: 'POST', body });
      setMsg(typeof r.granted === 'number' ? (r.granted ? `+${r.granted} season points` : 'Already claimed.') : 'Reward collected. Wear it from your profile.');
      load();
    } catch (e) { setMsg((e as ApiError).message); }
  }
  const max = s.tiers[s.tiers.length - 1]?.points ?? 1;
  return (
    <>
      <h1>{s.title}</h1>
      <p className="muted">{s.theme} Ends {new Date(s.endsAt).toLocaleDateString()}.</p>
      <section className="card" aria-labelledby="pts-h">
        <h2 id="pts-h">Your season points: <span data-testid="season-points">{s.myPoints}</span></h2>
        <div className="progress wide" role="progressbar" aria-label="Season track progress" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(s.myPoints, max)}><i style={{ width: `${Math.min(100, (s.myPoints / max) * 100)}%` }} /></div>
        <p className="small muted">{s.rules}</p>
        {!signedIn && <p className="small">Play any game to start earning. <Link href="/games">Find a game</Link></p>}
      </section>
      <section className="section" aria-labelledby="track-h">
        <h2 id="track-h">Reward track</h2>
        <ol className="tier-track list">
          {s.tiers.map((t) => (
            <li key={t.tier} className={`tier ${t.reached ? 'reached' : ''}`}>
              <b>Tier {t.tier}</b> <span className="small muted">{t.points} pts</span>
              {t.item && <p className="small"><span className="swatch" style={{ background: t.item.style || '#ffffff33' }} aria-hidden />{t.item.name} <span className="muted">({t.item.kind})</span></p>}
              {t.claimed ? <span className="small">✓ Collected</span>
                : t.reached ? <button className="btn small" onClick={() => claim({ tier: t.tier })}>Collect tier {t.tier}</button>
                : <span className="small muted">{t.points - s.myPoints} to go</span>}
            </li>
          ))}
        </ol>
        <p className="small muted">Every tier is free. You can collect tiers you reached until {new Date(s.claimUntil).toLocaleDateString()}.</p>
      </section>
      <section className="section" aria-labelledby="sch-h">
        <h2 id="sch-h">Seasonal challenges</h2>
        <ul className="list">
          {s.challenges.map((c) => (
            <li key={c.id} className="card" style={{ marginBottom: 8 }}>
              <b>{c.title}</b> <span className="small muted">+{c.points} season points</span>
              <div className="progress" role="progressbar" aria-label={c.title} aria-valuemin={0} aria-valuemax={c.target} aria-valuenow={c.progress}><i style={{ width: `${(c.progress / c.target) * 100}%` }} /></div>
              <span className="small">{c.progress} / {c.target}</span>{' '}
              {c.claimed ? <span className="small">✓ Claimed</span> : c.complete && <button className="btn small" onClick={() => claim({ challenge: c.id })}>Claim</button>}
            </li>
          ))}
        </ul>
      </section>
      {msg && <p role="status" className="notice">{msg}</p>}
      <p className="small"><Link href="/rankings?period=season">Season rankings</Link> · <Link href="/events">Events calendar</Link></p>
    </>
  );
}
