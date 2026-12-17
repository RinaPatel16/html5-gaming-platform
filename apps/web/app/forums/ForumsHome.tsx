'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Cat { slug: string; name: string; description: string; threads: number; lastPostAt: string | null }
interface Hit { kind: string; threadId: string; title: string; snippet: string }

/** Forums home (SOC-013): categories and search. */
export function ForumsHome() {
  const [cats, setCats] = useState<Cat[] | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => { api<{ categories: Cat[] }>('/forums').then((r) => setCats(r.categories)).catch(() => setCats([])); }, []);
  return (
    <>
      <h1>Community forums</h1>
      <p className="muted">Be kind, stay on topic and keep personal details to yourself. Read the <Link href="/guidelines">community guidelines</Link>. Posts with links or contact details, and all posts from players under 16, are checked by a moderator first.</p>
      <form role="search" className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) api<{ results: Hit[] }>(`/forums/search?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.results)).catch(() => setHits([])); }}>
        <label htmlFor="fsearch" className="small">Search the forums</label>
        <input id="fsearch" value={q} onChange={(e) => setQ(e.target.value)} minLength={2} maxLength={80} />
        <button className="btn small" type="submit">Search</button>
      </form>
      {hits && (
        <section className="section" aria-labelledby="hits-h">
          <h2 id="hits-h">Results ({hits.length})</h2>
          <ul className="list">{hits.map((h, i) => <li key={i} className="card" style={{ marginBottom: 6 }}><Link href={`/forums/thread/${h.threadId}`}><b>{h.title}</b></Link><div className="small muted">{h.kind === 'post' ? 'Reply: ' : ''}{h.snippet}</div></li>)}</ul>
        </section>
      )}
      {!cats && <div className="skeleton" style={{ height: 160 }} />}
      {cats && (
        <ul className="list">
          {cats.map((c) => (
            <li key={c.slug} className="card" style={{ marginBottom: 8 }}>
              <Link href={`/forums/${c.slug}`}><b>{c.name}</b></Link> <span className="small muted">{c.threads} threads</span>
              <div className="small muted">{c.description}</div>
            </li>
          ))}
        </ul>
      )}
      <p className="small"><Link href="/community">Polls and feature ideas</Link></p>
    </>
  );
}
