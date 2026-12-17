'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import { ReportContent } from './ReportContent';

interface Review { id: string; body: string; status: string; helpful: number; createdAt: string; editedAt: string | null; author: string; mine: boolean; voted: boolean }
interface Resp { reviews: Review[]; canReview: boolean; rules: string }

/** Player reviews (GD-015): from players who finished the game, screened, reportable, voted helpful. */
export function Reviews({ slug }: { slug: string }) {
  const [data, setData] = useState<Resp | null>(null);
  const [player, setPlayer] = useState(false);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<Resp>(`/games/${slug}/reviews`).then(setData).catch(() => setData(null)), [slug]);
  useEffect(() => { getMe().then((u) => setPlayer(u?.kind === 'player')); load(); }, [load]);
  if (!data) return null;
  const mine = data.reviews.find((r) => r.mine);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try { const r = await api<{ note: string | null }>(`/games/${slug}/review`, { method: 'PUT', body: { body: text } }); setMsg(r.note ?? 'Review posted. Thank you!'); setEditing(false); load(); }
    catch (err) { setMsg((err as ApiError).message); }
  }
  return (
    <section className="card" id="reviews" aria-labelledby="rev-h">
      <h2 id="rev-h">Player reviews</h2>
      <p className="small muted">{data.rules}</p>
      {(data.canReview && (!mine || editing)) && (
        <form onSubmit={save}>
          <label htmlFor="rev-text">{mine ? 'Edit your review' : 'Write a review'}</label>
          <textarea id="rev-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} minLength={20} maxLength={2000} required />
          <button className="btn small" type="submit">{mine ? 'Save review' : 'Post review'}</button>
        </form>
      )}
      {data.reviews.length === 0 ? <p className="muted small">No reviews yet.</p> : (
        <ul className="list">
          {data.reviews.map((r) => (
            <li key={r.id} style={{ borderTop: '1px solid #ffffff1a', padding: '8px 0' }}>
              <p className="small muted"><b>{r.author}</b> · {new Date(r.createdAt).toLocaleDateString()}{r.editedAt && ' · edited'}{r.status === 'pending' && ' · only you can see this until a moderator checks it'}</p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{r.body}</p>
              <div className="row">
                <span className="small">{r.helpful} found this helpful</span>
                {r.mine ? <>
                  <button className="btn ghost small" onClick={() => { setText(r.body); setEditing(true); }}>Edit</button>
                  <button className="btn ghost small" onClick={async () => { await api(`/games/${slug}/review`, { method: 'DELETE' }); load(); }}>Delete</button>
                </> : player && <>
                  <button className="btn ghost small" aria-pressed={r.voted} onClick={async () => { try { await api(`/reviews/${r.id}/helpful`, { method: 'POST', body: { helpful: !r.voted } }); load(); } catch (e) { setMsg((e as ApiError).message); } }}>{r.voted ? '✓ Helpful' : 'Helpful'}</button>
                  <ReportContent kind="review" id={r.id} />
                </>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {msg && <p role="status" className="small">{msg}</p>}
    </section>
  );
}
