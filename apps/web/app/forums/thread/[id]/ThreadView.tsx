'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';
import { ReportContent } from '@/components/ReportContent';

interface Post { id: string; hidden: boolean; body: string; author: string; title?: string | null; createdAt: string; editedAt?: string | null; status: string; mine: boolean }
interface Thread { id: string; title: string; body: string; status: string; pinned: boolean; locked: boolean; createdAt: string; editedAt: string | null; category: { slug: string; name: string }; game: { slug: string; title: string } | null; author: string; mine: boolean; posts: Post[] }

/** A forum thread (SOC-013): replies, edit and delete your own, report others. */
export function ThreadView({ id }: { id: string }) {
  const [t, setT] = useState<Thread | null>(null);
  const [missing, setMissing] = useState(false);
  const [me, setMe] = useState<User | null>(null);
  const [reply, setReply] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<Thread>(`/threads/${id}`).then(setT).catch((e) => { if ((e as ApiError).status === 404) setMissing(true); }), [id]);
  useEffect(() => { getMe().then(setMe); load(); }, [load]);
  if (missing) return <><h1>Thread not found</h1><p>It may have been removed. <Link href="/forums">Back to the forums</Link></p></>;
  if (!t) return <div className="skeleton" style={{ height: 200 }} />;
  const run = async (fn: () => Promise<{ note?: string | null } | void>) => { try { const r = await fn(); setMsg((r && r.note) || null); await load(); } catch (e) { setMsg((e as ApiError).message); } };
  return (
    <>
      <p className="small"><Link href={`/forums/${t.category.slug}`}>← {t.category.name}</Link></p>
      <article className="card">
        <h1>{t.title}</h1>
        <p className="small muted">by {t.author} · {new Date(t.createdAt).toLocaleString()}{t.editedAt && ' · edited'}{t.game && <> · <Link href={`/game/${t.game.slug}`}>{t.game.title}</Link></>}</p>
        {t.status === 'pending' && <p className="notice">Only you can see this until a moderator checks it.</p>}
        <p style={{ whiteSpace: 'pre-wrap' }}>{t.body}</p>
        <div className="row">{t.mine ? <button className="btn ghost small" onClick={() => { if (confirm('Delete this thread?')) void run(() => api(`/threads/${id}`, { method: 'DELETE' })); }}>Delete</button> : me?.kind === 'player' && <ReportContent kind="thread" id={t.id} />}</div>
      </article>
      <section aria-labelledby="replies-h" className="section">
        <h2 id="replies-h">Replies ({t.posts.filter((p) => !p.hidden).length})</h2>
        {t.posts.map((p) => (
          <article key={p.id} className="card" style={{ marginBottom: 8 }}>
            {p.hidden ? <p className="muted small">Hidden: you blocked this player, or they blocked you.</p> : (
              <>
                <p className="small muted"><b>{p.author}</b>{p.title && ` · ${p.title}`} · {new Date(p.createdAt).toLocaleString()}{p.editedAt && ' · edited'}{p.status === 'pending' && ' · waiting for a moderator'}</p>
                {editing?.id === p.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); void run(() => api(`/posts/${p.id}`, { method: 'PATCH', body: { body: editing.body } })).then(() => setEditing(null)); }}>
                    <label className="small" htmlFor={`ed-${p.id}`}>Edit your reply</label>
                    <textarea id={`ed-${p.id}`} rows={3} value={editing.body} onChange={(e) => setEditing({ id: p.id, body: e.target.value })} />
                    <button className="btn small" type="submit">Save</button> <button className="btn ghost small" type="button" onClick={() => setEditing(null)}>Cancel</button>
                  </form>
                ) : <p style={{ whiteSpace: 'pre-wrap' }}>{p.body}</p>}
                <div className="row">
                  {p.mine ? <>
                    <button className="btn ghost small" onClick={() => setEditing({ id: p.id, body: p.body })}>Edit</button>
                    <button className="btn ghost small" onClick={() => { if (confirm('Delete this reply?')) void run(() => api(`/posts/${p.id}`, { method: 'DELETE' })); }}>Delete</button>
                  </> : me?.kind === 'player' && <ReportContent kind="post" id={p.id} />}
                </div>
              </>
            )}
          </article>
        ))}
      </section>
      {t.locked ? <p className="notice">This thread is locked.</p> : me?.kind === 'player' ? (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/threads/${id}/posts`, { method: 'POST', body: { body: reply } })).then(() => setReply('')); }}>
          <label htmlFor="reply">Your reply</label>
          <textarea id="reply" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} minLength={2} maxLength={5000} required />
          <button className="btn" type="submit">Post reply</button>
        </form>
      ) : <p className="small"><Link href={`/register?next=/forums/thread/${id}`}>Create a free account</Link> to reply.</p>}
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
