'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Score { id: string; game: string; player: string; score: number; rawScore: number | null; status: string; mode: string; variant: string; integrity: string; hints: number; gameVersion: string | null; finishedAt: string; reason: string | null; reviewNote: string | null; appeal: string | null }
interface Appeal { sessionId: string; game: string; player: string; score: number; scoreStatus: string; why: string | null; variant: string; message: string; createdAt: string }

/** Score integrity (SCR-009, PLY-020): review and remove scores, resolve appeals, reset boards, set hint penalties. */
export function AdminIntegrity({ isAdmin, games }: { isAdmin: boolean; games: { slug: string; title: string; variants?: string[] }[] }) {
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [status, setStatus] = useState<'finished' | 'rejected' | 'removed'>('finished');
  const [scores, setScores] = useState<Score[]>([]);
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [hint, setHint] = useState({ slug: 'pair-bloom', mode: 'unranked' as 'unranked' | 'penalty', penalty: 50 });
  const [reset, setReset] = useState({ slug: games[0]?.slug ?? '', variant: '' });

  const load = useCallback(async () => {
    const [s, a] = await Promise.all([api<{ scores: Score[] }>(`/admin/scores?status=${status}&limit=30`), api<{ appeals: Appeal[] }>('/admin/appeals')]);
    setScores(s.scores); setAppeals(a.appeals);
  }, [status]);
  useEffect(() => { void load(); }, [load]);

  async function change(label: string, fn: (r: string) => Promise<unknown>) {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: done.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  const resetGame = games.find((g) => g.slug === reset.slug);

  return (
    <section className="card" aria-labelledby="int-h">
      <h2 id="int-h">Score integrity</h2>
      <div className="field"><label htmlFor="int-reason">Reason (shown in the audit log; for removals and appeals, also to the player)</label><input id="int-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. impossible time on level 3" /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Appeals ({appeals.length} open)</h3>
      {appeals.length === 0 ? <p className="muted small">No open appeals.</p> : (
        <table className="table"><thead><tr><th>Run</th><th>Why it did not count</th><th>Player says</th><th /></tr></thead>
          <tbody>{appeals.map((a) => (
            <tr key={a.sessionId}><td>{a.game} ({a.variant})<div className="small muted">{a.player} · {a.score}</div></td><td className="small">{a.why}</td><td className="small">{a.message}</td>
              <td><button className="btn ghost small" aria-label={`Reinstate ${a.player}'s ${a.game} score`} onClick={() => change('Reinstated', (r) => api(`/admin/appeals/${a.sessionId}/resolve`, { method: 'POST', body: { decision: 'reinstated', resolution: r } }))}>Reinstate</button>
                <button className="btn ghost small" aria-label={`Uphold decision on ${a.player}'s ${a.game} score`} onClick={() => change('Upheld', (r) => api(`/admin/appeals/${a.sessionId}/resolve`, { method: 'POST', body: { decision: 'upheld', resolution: r } }))}>Uphold</button></td></tr>))}</tbody></table>
      )}

      <h3>Scores</h3>
      <div className="tabs" role="tablist">
        {(['finished', 'rejected', 'removed'] as const).map((s) => <button key={s} role="tab" aria-selected={status === s} onClick={() => setStatus(s)}>{s === 'finished' ? 'Counted (top)' : s === 'rejected' ? 'Not confirmed' : 'Removed'}</button>)}
      </div>
      <table className="table"><thead><tr><th>Game</th><th>Player</th><th>Score</th><th>Details</th><th /></tr></thead>
        <tbody>{scores.map((s) => (
          <tr key={s.id}><td>{s.game}<div className="small muted">{s.variant} · {s.mode}</div></td><td>{s.player}</td>
            <td>{s.score}{s.rawScore !== null && s.rawScore !== s.score && <div className="small muted">before hints {s.rawScore}</div>}</td>
            <td className="small">{s.integrity}{s.hints ? ` · ${s.hints} hints` : ''}{s.gameVersion ? ` · v${s.gameVersion}` : ''}{s.reason ? ` · ${s.reason}` : ''}{s.reviewNote ? ` · ${s.reviewNote}` : ''}{s.appeal ? ` · appeal ${s.appeal}` : ''}</td>
            <td>{s.status === 'finished' && <button className="btn ghost small" aria-label={`Remove ${s.player}'s ${s.game} score`} onClick={() => change('Score removed', (r) => api(`/admin/scores/${s.id}/remove`, { method: 'POST', body: { reason: r } }))}>Remove</button>}</td></tr>))}</tbody></table>

      {isAdmin && (
        <>
          <h3>Hint penalties</h3>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void change('Hint policy', (r) => api(`/admin/games/${hint.slug}/hint-policy`, { method: 'PUT', body: { mode: hint.mode, penalty: hint.penalty, reason: r } })); }}>
            <div className="field"><label htmlFor="hp-game">Game</label><select id="hp-game" value={hint.slug} onChange={(e) => setHint({ ...hint, slug: e.target.value })}>{games.map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}</select></div>
            <div className="field"><label htmlFor="hp-mode">When a hint is used</label><select id="hp-mode" value={hint.mode} onChange={(e) => setHint({ ...hint, mode: e.target.value as 'unranked' | 'penalty' })}><option value="unranked">Run is not ranked</option><option value="penalty">Run stays ranked, minus points</option></select></div>
            {hint.mode === 'penalty' && <div className="field"><label htmlFor="hp-pen">Points per hint</label><input id="hp-pen" type="number" min={1} max={10000} value={hint.penalty} onChange={(e) => setHint({ ...hint, penalty: Number(e.target.value) })} /></div>}
            <button className="btn small">Save hint policy</button>
          </form>

          <h3>Reset a leaderboard</h3>
          <p className="small muted">The current standings are kept as a past board, then the board starts empty.</p>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void change('Board reset', (r) => api(`/admin/leaderboards/${reset.slug}/reset`, { method: 'POST', body: { reason: r, ...(reset.variant ? { variant: reset.variant } : {}) } })); }}>
            <div className="field"><label htmlFor="rs-game">Game</label><select id="rs-game" value={reset.slug} onChange={(e) => setReset({ slug: e.target.value, variant: '' })}>{games.map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}</select></div>
            {(resetGame?.variants?.length ?? 0) > 1 && <div className="field"><label htmlFor="rs-var">Variant</label><select id="rs-var" value={reset.variant} onChange={(e) => setReset({ ...reset, variant: e.target.value })}><option value="">Default</option>{resetGame!.variants!.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>}
            <button className="btn danger small">Reset board</button>
          </form>
        </>
      )}
    </section>
  );
}
