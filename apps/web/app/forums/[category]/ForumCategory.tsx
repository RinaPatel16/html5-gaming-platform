'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Thread { id: string; title: string; status: string; pinned: boolean; locked: boolean; replies: number; lastPostAt: string; author: string; game: { slug: string; title: string } | null }
interface Resp { category: { slug: string; name: string; description: string; staffOnly: boolean }; threads: Thread[]; total: number; page: number; pageSize: number }

export function ForumCategory({ slug, game }: { slug: string; game?: string }) {
  const router = useRouter();
  const [data, setData] = useState<Resp | null>(null);
  const [missing, setMissing] = useState(false);
  const [me, setMe] = useState<User | null>(null);
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({ title: '', body: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<Resp>(`/forums/${slug}?page=${page}${game ? `&game=${game}` : ''}`).then(setData).catch((e) => { if ((e as ApiError).status === 404) setMissing(true); }), [slug, page, game]);
  useEffect(() => { getMe().then(setMe); load(); }, [load]);
  if (missing) return <><h1>Forum not found</h1><Link href="/forums">All forums</Link></>;
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;
  const canPost = me?.kind === 'player' && (!data.category.staffOnly || me.role === 'admin' || me.role === 'editor');
  async function post(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ id: string; status: string; note: string | null }>(`/forums/${slug}/threads`, { method: 'POST', body: game ? { ...form, game } : form });
      if (r.status === 'pending') { setMsg(r.note); setForm({ title: '', body: '' }); load(); }
      else router.push(`/forums/thread/${r.id}`);
    } catch (err) { setMsg((err as ApiError).message); }
  }
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <>
      <p className="small"><Link href="/forums">← Forums</Link>{game && <> · Showing threads about one game. <Link href={`/forums/${slug}`}>Show all</Link></>}</p>
      <h1>{data.category.name}</h1>
      <p className="muted">{data.category.description}</p>
      {data.threads.length === 0 ? <p className="muted">No threads yet.</p> : (
        <ul className="list">
          {data.threads.map((t) => (
            <li key={t.id} className="card" style={{ marginBottom: 6 }}>
              {t.pinned && <span className="badge">Pinned</span>} {t.locked && <span className="badge">Locked</span>} {t.status === 'pending' && <span className="badge">Waiting for a moderator</span>}{' '}
              <Link href={`/forums/thread/${t.id}`}><b>{t.title}</b></Link>
              <div className="small muted">by {t.author}{t.game ? ` · ${t.game.title}` : ''} · {t.replies} replies · {new Date(t.lastPostAt).toLocaleString()}</div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && <div className="row"><button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="small">Page {page} of {pages}</span><button className="btn ghost small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
      {canPost ? (
        <form className="card stack" onSubmit={post} aria-labelledby="nt-h">
          <h2 id="nt-h">Start a thread</h2>
          <div className="field"><label htmlFor="nt-title">Title</label><input id="nt-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} minLength={4} maxLength={120} required /></div>
          <div className="field"><label htmlFor="nt-body">Message</label><textarea id="nt-body" rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} minLength={2} maxLength={5000} required /></div>
          <button className="btn" type="submit">Post thread</button>
        </form>
      ) : !data.category.staffOnly && <p className="small"><Link href={`/register?next=/forums/${slug}`}>Create a free account</Link> to post.</p>}
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
