'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

export interface ChallengeView {
  code: string; path: string; game: { slug: string; title: string }; setBy: string; isMine: boolean; target: number;
  createdAt: string; expiresAt: string; expired: boolean; attempts: { rank: number; name: string; score: number; beat: boolean; isMe: boolean }[];
}

/** Best attempt per player on this challenge. Refreshes after each finished run. */
export function ChallengeBoard({ initial }: { initial: ChallengeView }) {
  const [c, setC] = useState(initial);
  useEffect(() => {
    const reload = () => { api<ChallengeView>(`/challenges/${initial.code}`).then(setC).catch(() => undefined); };
    reload(); // personalise (isMine / isMe) with the viewer's session
    window.addEventListener('h5:score', reload);
    return () => window.removeEventListener('h5:score', reload);
  }, [initial.code]);
  return (
    <section className="card" aria-labelledby="cb-h">
      <h2 id="cb-h">Challenge board</h2>
      <p className="small">Score to beat: <b>{c.target}</b>, set by {c.setBy}</p>
      {c.attempts.length ? (
        <ol className="lb" style={{ paddingLeft: 20 }}>
          {c.attempts.map((a) => (
            <li key={a.rank} className={a.isMe ? 'me' : ''}>
              {a.name}{a.isMe ? ' (you)' : ''}: <b>{a.score}</b>{a.beat ? ' ✓ beat it' : ''}
            </li>
          ))}
        </ol>
      ) : <p className="muted small">No one has tried yet. Be the first!</p>}
    </section>
  );
}
