'use client';
/** Audience tests (DEV-018): opted-in players 16+ try approved, unreleased builds and say if they liked them. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

interface Offer { buildId: string; version: string; slug: string; title: string; shortDescription: string; token: string }
export function Playtests() {
  const [state, setState] = useState<{ playtester: boolean; items: Offer[] } | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const u = await getMe();
    if (!u || u.kind !== 'player') { setSignedIn(false); return; }
    setState(await api('/playtests'));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const toggle = async (on: boolean) => { try { await api('/me/playtester', { method: 'POST', body: { on } }); await load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="stack">
      <h1>Try new games</h1>
      <p className="muted">Developers ask a small group of players to try a game before it is released. These games have passed our review. Runs don&apos;t count for leaderboards or rewards.</p>
      {err && <p className="error-text" role="alert">{err}</p>}
      {!signedIn && <p><Link href="/login?next=/playtests">Sign in</Link> to take part.</p>}
      {state && !state.playtester && <button className="btn" onClick={() => toggle(true)}>Yes, show me new games to try</button>}
      {state?.playtester && <>
        <p className="small">You are a playtester. <button className="btn ghost small" onClick={() => toggle(false)}>Stop</button></p>
        {state.items.length === 0 ? <p className="notice">Nothing to try right now.</p> : (
          <ul className="grid">{state.items.map((o) => <li key={o.buildId} className="card"><strong>{o.title}</strong><p className="small">{o.shortDescription}</p>
            <a className="btn small" href={`/developers/preview/${o.buildId}?t=${encodeURIComponent(o.token)}&test=1`}>Try it</a></li>)}</ul>
        )}
      </>}
    </div>
  );
}
