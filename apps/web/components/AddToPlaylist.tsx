'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

interface Mine { code: string; title: string; games: number }

/** Add this game to one of your playlists (INN-004). Players only. */
export function AddToPlaylist({ slug, title }: { slug: string; title: string }) {
  const [lists, setLists] = useState<Mine[] | null>(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [player, setPlayer] = useState(false);
  useEffect(() => { getMe().then((u) => setPlayer(u?.kind === 'player')); }, []);
  if (!player) return null;
  const toggle = async () => {
    setOpen(!open);
    if (!lists) setLists((await api<{ items: Mine[] }>('/me/playlists')).items);
  };
  const add = async (code: string, name: string) => {
    try { await api(`/playlists/${code}/games`, { method: 'POST', body: { game: slug } }); setMsg(`Added ${title} to ${name}.`); }
    catch (e) { setMsg((e as Error).message); }
  };
  const create = async () => {
    try { const p = await api<{ code: string; title: string }>('/playlists', { method: 'POST', body: { title: `My ${title} mix`, games: [slug] } }); setMsg(`Made a new playlist: ${p.title}.`); setLists(null); setOpen(false); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div>
      <button className="btn ghost small" aria-expanded={open} onClick={() => void toggle()}>➕ Add to playlist</button>
      {open && lists && (
        <div className="card" style={{ marginTop: 8 }}>
          {lists.length === 0 && <p className="muted small">No playlists yet.</p>}
          <ul className="list">{lists.map((l) => <li key={l.code}><button className="btn ghost small" onClick={() => void add(l.code, l.title)}>{l.title} ({l.games})</button></li>)}</ul>
          <div className="row"><button className="btn small" onClick={() => void create()}>New playlist with this game</button><Link className="small" href="/playlists">Manage playlists</Link></div>
        </div>
      )}
      {msg && <p role="status" className="small">{msg}</p>}
    </div>
  );
}
