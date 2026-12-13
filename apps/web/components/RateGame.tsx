'use client';
import { useEffect, useState } from 'react';
import { api, ApiError, ensureUser, getMe } from '@/lib/client-api';

type Rating = { likes: number; dislikes: number; total: number; likedPercent: number | null };

/** Like/dislike (GD-016). Only players who finished the game can vote; results show after enough votes. */
export function RateGame({ slug, initial }: { slug: string; initial: Rating }) {
  const [rating, setRating] = useState(initial);
  const [mine, setMine] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    getMe().then((me) => { if (me) api<{ myRating: number }>(`/games/${slug}`).then((g) => setMine(g.myRating)).catch(() => undefined); });
  }, [slug]);
  async function vote(v: 1 | -1) {
    const value = mine === v ? 0 : v;
    try {
      await ensureUser();
      const r = await api<{ myRating: number; rating: Rating }>(`/games/${slug}/rating`, { method: 'PUT', body: { value } });
      setMine(r.myRating); setRating(r.rating); setMsg(value ? 'Thanks for rating.' : 'Rating removed.');
    } catch (e) { setMsg((e as ApiError).message); }
  }
  return (
    <section className="card" aria-labelledby="rate-h" data-testid="rate">
      <h2 id="rate-h">Did you enjoy it?</h2>
      <div className="row">
        <button className={`btn small ${mine === 1 ? '' : 'secondary'}`} aria-pressed={mine === 1} onClick={() => vote(1)}>👍 Like</button>
        <button className={`btn small ${mine === -1 ? '' : 'secondary'}`} aria-pressed={mine === -1} onClick={() => vote(-1)}>👎 Not for me</button>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        {rating.likedPercent !== null ? `${rating.likedPercent}% of ${rating.total} players liked it.` : 'Not enough ratings yet to show a score.'} Only people who finished a game can rate it.
      </p>
      {msg && <p className="small" role="status">{msg}</p>}
    </section>
  );
}
