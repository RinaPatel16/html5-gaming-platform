'use client';
/** Trusted reviewers (SOC-018) play builds waiting for review and give advice. Staff make the decision. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Item { id: string; version: string; slug: string; title: string; release_notes: string; my_vote: string | null; previewToken: string }
export function CommunityReview() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { try { setItems((await api<{ items: Item[] }>('/community-review')).items); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="stack">
      <h1>Community review</h1>
      <p className="muted">Play each build first, then say whether it looks ready. Your vote is advice for our reviewers, weighted by your trust score; it doesn&apos;t decide on its own.</p>
      {err && <p className="error-text" role="alert">{err}</p>}
      {msg && <p className="notice" role="status">{msg}</p>}
      {items?.length === 0 && <p className="notice">Nothing waiting right now.</p>}
      {items?.map((b) => <Vote key={b.id} b={b} done={(t) => { setMsg(t); void load(); }} fail={setErr} />)}
    </div>
  );
}
function Vote({ b, done, fail }: { b: Item; done: (t: string) => void; fail: (t: string) => void }) {
  const [reason, setReason] = useState('');
  const send = async (vote: 'approve' | 'concerns') => { try { await api(`/community-review/${b.id}/vote`, { method: 'POST', body: { vote, reason } }); done('Thanks, your advice was recorded.'); } catch (e) { fail((e as Error).message); } };
  return (
    <article className="card stack" aria-label={`${b.title} ${b.version}`}>
      <h2>{b.title} {b.version}</h2>
      {b.release_notes && <p className="small">{b.release_notes}</p>}
      <p><a className="btn small" href={`/developers/preview/${b.id}?t=${encodeURIComponent(b.previewToken)}`} target="_blank" rel="noopener">Play this build</a>{b.my_vote && <span className="small muted"> · You said: {b.my_vote}</span>}</p>
      <div className="field"><label htmlFor={`cr-${b.id}`}>What did you notice? (needed for concerns)</label><textarea id={`cr-${b.id}`} maxLength={600} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <div className="row"><button className="btn small" onClick={() => send('approve')}>Looks ready</button><button className="btn ghost small" onClick={() => send('concerns')}>I have concerns</button></div>
    </article>
  );
}
