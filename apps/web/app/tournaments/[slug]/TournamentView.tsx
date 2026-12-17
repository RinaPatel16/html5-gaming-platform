'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Match { id: number; round: number; slot: number; a: string | null; b: string | null; aScore: number | null; bScore: number | null; winner: 'a' | 'b' | null; decidedBy: string | null; mine: boolean; canDispute: boolean; dispute: { status: string; resolution: string | null } | null }
interface T {
  slug: string; title: string; description: string; game: { slug: string; title: string }; capacity: number; registrationOpens: string; startsAt: string; roundHours: number;
  status: 'scheduled' | 'running' | 'finished' | 'cancelled'; rounds: number; registrationOpen: boolean; registered: boolean; entrants: number; champion: string | null;
  rewardItem: { name: string; kind: string; style: string } | null; roundsInfo: { round: number; from: string; to: string }[]; matches: Match[];
  standings: { name: string; placement: string; isMe: boolean }[]; rules: string;
}
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const roundName = (r: number, total: number) => (r === total ? 'Final' : r === total - 1 ? 'Semi-finals' : `Round ${r}`);

/** A tournament (TRN-004): registration, bracket, standings, rules and disputes. */
export function TournamentView({ slug }: { slug: string }) {
  const [t, setT] = useState<T | null>(null);
  const [me, setMe] = useState<User | null>(null);
  const [missing, setMissing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [disputing, setDisputing] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(() => api<T>(`/tournaments/${slug}`).then(setT).catch((e) => { if ((e as ApiError).status === 404) setMissing(true); }), [slug]);
  useEffect(() => { getMe().then(setMe); load(); }, [load]);
  if (missing) return <><h1>Tournament not found</h1><p><Link href="/tournaments">All tournaments</Link></p></>;
  if (!t) return <div className="skeleton" style={{ height: 200 }} />;
  async function act(method: 'POST' | 'DELETE') {
    try { setT(await api<T>(`/tournaments/${slug}/register`, { method, body: {} })); setMsg(method === 'POST' ? "You're in. We'll tell you when it starts." : 'Registration withdrawn.'); }
    catch (e) { setMsg((e as ApiError).message); }
  }
  async function dispute(id: number) {
    try { await api(`/tournaments/${slug}/matches/${id}/dispute`, { method: 'POST', body: { reason } }); setDisputing(null); setReason(''); setMsg('Dispute sent. A moderator will review it.'); load(); }
    catch (e) { setMsg((e as ApiError).message); }
  }
  const rounds = Array.from({ length: t.rounds }, (_, i) => i + 1);
  return (
    <>
      <p className="small"><Link href="/tournaments">← Tournaments</Link></p>
      <h1>{t.title}</h1>
      <p className="muted">{t.game.title} · {t.entrants}/{t.capacity} players · starts {fmt(t.startsAt)} · {t.roundHours} h per round</p>
      {t.description && <p>{t.description}</p>}
      {t.status === 'cancelled' && <p className="notice warn">This tournament was cancelled.</p>}
      {t.champion && <p className="notice ok" data-testid="champion">🏆 Champion: <b>{t.champion}</b></p>}
      {t.rewardItem && <p className="small">Winner's reward: <span className="swatch" style={{ background: t.rewardItem.style || '#ffffff33' }} aria-hidden />{t.rewardItem.name} ({t.rewardItem.kind}). No entry fee, no cash prizes.</p>}
      {t.status === 'scheduled' && (
        <div className="card">
          {t.registrationOpen ? (
            !me || me.kind !== 'player'
              ? <p>Tournaments need a free account. <Link href={`/register?next=/tournaments/${slug}`}>Create one</Link> or <Link href={`/login?next=/tournaments/${slug}`}>log in</Link>.</p>
              : t.registered
                ? <><p>You're registered.</p><button className="btn secondary" onClick={() => act('DELETE')}>Withdraw</button></>
                : <button className="btn" onClick={() => act('POST')} disabled={t.entrants >= t.capacity}>{t.entrants >= t.capacity ? 'Full' : 'Register'}</button>
          ) : <p>Registration opens {fmt(t.registrationOpens)}.</p>}
        </div>
      )}
      {t.status === 'running' && t.registered && <p><Link className="btn" href={`/game/${t.game.slug}`}>▶ Play your round</Link></p>}
      {t.matches.length > 0 && (
        <section className="section" aria-labelledby="bracket-h">
          <h2 id="bracket-h">Bracket</h2>
          <div className="bracket">
            {rounds.map((r) => (
              <div key={r}>
                <h3 className="small">{roundName(r, t.rounds)}</h3>
                {t.roundsInfo[r - 1] && <p className="small muted">{fmt(t.roundsInfo[r - 1]!.from)} to {fmt(t.roundsInfo[r - 1]!.to)}</p>}
                {t.matches.filter((m) => m.round === r).map((m) => (
                  <div key={m.id} className="match" aria-label={`${roundName(r, t.rounds)} match ${m.slot + 1}`}>
                    <div className={m.winner === 'a' ? 'win' : ''}>{m.a ?? 'TBD'} {m.aScore !== null && <span className="muted">({m.aScore})</span>}</div>
                    <div className={m.winner === 'b' ? 'win' : ''}>{m.b ?? 'TBD'} {m.bScore !== null && <span className="muted">({m.bScore})</span>}</div>
                    {m.decidedBy && m.decidedBy !== 'scores' && <div className="small muted">{m.decidedBy === 'bye' ? 'Bye' : m.decidedBy === 'walkover' ? 'Walkover' : 'Decided by a moderator'}</div>}
                    {m.dispute && <div className="small">Your dispute: {m.dispute.status}{m.dispute.resolution ? `: ${m.dispute.resolution}` : ''}</div>}
                    {m.canDispute && disputing !== m.id && <button className="btn ghost small" onClick={() => setDisputing(m.id)}>Dispute result</button>}
                    {disputing === m.id && (
                      <form onSubmit={(e) => { e.preventDefault(); void dispute(m.id); }}>
                        <label className="small" htmlFor={`dr-${m.id}`}>What went wrong?</label>
                        <textarea id={`dr-${m.id}`} value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={1000} required rows={3} />
                        <button className="btn small" type="submit">Send dispute</button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
      {t.standings.length > 0 && (
        <section className="section" aria-labelledby="stand-h">
          <h2 id="stand-h">{t.status === 'scheduled' ? 'Registered players' : 'Standings'}</h2>
          <table className="table"><thead><tr><th scope="col">Player</th><th scope="col">Result</th></tr></thead>
            <tbody>{t.standings.map((s) => <tr key={s.name} className={s.isMe ? 'me' : ''}><td>{s.name}{s.isMe && ' (you)'}</td><td>{s.placement}</td></tr>)}</tbody></table>
        </section>
      )}
      <details><summary className="small"><b>Rules</b></summary><p className="small">{t.rules}</p></details>
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
