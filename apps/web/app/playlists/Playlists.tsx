'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

interface Mine { code: string; title: string; shared: boolean; games: number }

/** Player playlists (INN-004): make, share by link, remix. */
export function Playlists() {
  const [player, setPlayer] = useState<boolean | null>(null);
  const [items, setItems] = useState<Mine[]>([]);
  const [title, setTitle] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setItems((await api<{ items: Mine[] }>('/me/playlists')).items), []);
  useEffect(() => { getMe().then((u) => { const p = u?.kind === 'player'; setPlayer(p); if (p) void load(); }); }, [load]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('/playlists', { method: 'POST', body: { title } }); setTitle(''); setMsg({ ok: true, text: 'Playlist made. Add games from any game page.' }); await load(); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  };
  return (
    <>
      <h1>My playlists</h1>
      <p className="muted">Line up the games you love, share the list by link, or remix someone else&apos;s. Shared lists are only visible to people with the link.</p>
      {player === false && <div className="notice"><Link href="/register?next=/playlists">Create a free account</Link> or <Link href="/login?next=/playlists">sign in</Link> to make playlists.</div>}
      {player && (
        <>
          <form className="card row" onSubmit={(e) => void create(e)} style={{ marginBottom: 16 }}>
            <div className="field" style={{ flex: 1 }}><label htmlFor="pl-title">New playlist name</label><input id="pl-title" value={title} minLength={2} maxLength={60} required onChange={(e) => setTitle(e.target.value)} /></div>
            <button className="btn">Create playlist</button>
          </form>
          {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
          {items.length === 0 ? <p className="muted">No playlists yet.</p> : (
            <ul className="grid-cards">{items.map((p) => (
              <li key={p.code} className="card"><h2 style={{ marginTop: 0 }}><Link href={`/playlist/${p.code}`}>{p.title}</Link></h2><p className="small muted">{p.games} {p.games === 1 ? 'game' : 'games'} · {p.shared ? 'Shared by link' : 'Private'}</p></li>
            ))}</ul>
          )}
        </>
      )}
    </>
  );
}
