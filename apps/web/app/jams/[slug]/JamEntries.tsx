'use client';
import { useState } from 'react';
import { GameCard } from '@/components/GameCard';
import { api } from '@/lib/client-api';
import type { Jam } from './page';

/** Entries, rating during voting (DEV-015; votes are weighted by trust, SOC-019) and results afterwards. */
export function JamEntries({ jam }: { jam: Jam }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const vote = async (entryId: string, score: number) => {
    try { await api(`/jams/${jam.slug}/votes`, { method: 'POST', body: { entryId, score } }); setMsg({ ok: true, text: `Thanks! You gave ${score} of 5.` }); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  if (!jam.entries.length) return <p className="notice">No entries yet.</p>;
  return (
    <section aria-labelledby="je-h" className="stack">
      <h2 id="je-h">{jam.phase === 'results' ? 'Results' : 'Entries'}</h2>
      {jam.phase === 'voting' && <p className="small muted">Play an entry to the end, then rate it. Ratings stay hidden until voting closes. New accounts count for less, so results can&apos;t be swung by a crowd of new sign-ups.</p>}
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <ol className="grid">
        {jam.entries.map((e, i) => (
          <li key={e.entryId} className="stack">
            <GameCard game={e.game} />
            {jam.phase === 'results' && <p className="small" data-testid="jam-result">#{i + 1} · {e.score == null ? `fewer than ${jam.minVotes} votes` : `${e.score} of 5 from ${e.votes} votes`}</p>}
            {jam.phase === 'voting' && (
              <div className="row" role="group" aria-label={`Rate ${e.game.title}`}>
                {[1, 2, 3, 4, 5].map((n) => <button key={n} className="btn ghost small" onClick={() => vote(e.entryId, n)} aria-label={`${n} of 5`}>{'★'.repeat(n)}</button>)}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
