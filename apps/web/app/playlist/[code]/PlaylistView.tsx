'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import { GameGrid } from '@/components/GameCard';
import type { GameCard } from '@/lib/types';

interface Playlist { code: string; title: string; description: string | null; shared: boolean; mine: boolean; owner: string; remixedFrom: string | null; games: GameCard[] }

/** One playlist (INN-004): play through it, share it, or remix it into your own. */
export function PlaylistView({ code }: { code: string }) {
  const router = useRouter();
  const [p, setP] = useState<Playlist | null>(null);
  const [missing, setMissing] = useState(false);
  const [player, setPlayer] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => { try { setP(await api<Playlist>(`/playlists/${code}`)); } catch { setMissing(true); } }, [code]);
  useEffect(() => { void load(); getMe().then((u) => setPlayer(u?.kind === 'player')); }, [load]);
  if (missing) return <><h1>Playlist not found</h1><p>This playlist is private or no longer exists. <Link href="/playlists">Your playlists</Link></p></>;
  if (!p) return <div className="skeleton" style={{ height: 400 }} aria-busy="true" aria-label="Loading playlist" />;
  const update = async (body: object) => { try { setP(await api<Playlist>(`/playlists/${code}`, { method: 'PATCH', body })); } catch (e) { setMsg((e as Error).message); } };
  const remix = async () => {
    try { const r = await api<Playlist>('/playlists', { method: 'POST', body: { title: `${p.title} (remix)`.slice(0, 60), remixOf: code } }); router.push(`/playlist/${r.code}`); }
    catch (e) { setMsg((e as Error).message); }
  };
  const remove = async () => { await api(`/playlists/${code}`, { method: 'DELETE' }); router.push('/playlists'); };
  const share = async () => {
    const url = `${window.location.origin}/playlist/${code}`;
    try { await navigator.clipboard.writeText(url); setMsg('Link copied.'); } catch { setMsg(url); }
  };
  return (
    <>
      <h1>{p.title}</h1>
      <p className="muted">{p.description ?? ''} {p.mine ? '' : `A playlist by ${p.owner}.`} {p.remixedFrom && <>Remixed from <Link href={`/playlist/${p.remixedFrom}`}>another playlist</Link>.</>}</p>
      <div className="row" style={{ marginBottom: 16 }}>
        {p.games[0] && <Link className="btn" href={`/game/${p.games[0].slug}`}>▶ Play the first game</Link>}
        {p.mine && <button className="btn secondary small" onClick={() => void update({ shared: !p.shared })}>{p.shared ? 'Make private' : 'Share by link'}</button>}
        {p.mine && p.shared && <button className="btn ghost small" onClick={() => void share()}>Copy link</button>}
        {!p.mine && player && <button className="btn secondary small" onClick={() => void remix()}>Remix into my playlists</button>}
        {p.mine && <button className="btn ghost small" onClick={() => void remove()}>Delete playlist</button>}
      </div>
      {msg && <p role="status" className="small">{msg}</p>}
      <GameGrid games={p.games} empty={<p className="muted">No games yet. Use “Add to playlist” on any game page.</p>} />
      {p.mine && p.games.length > 0 && (
        <details className="card" style={{ marginTop: 16 }}><summary>Remove games</summary>
          <ul className="list">{p.games.map((g) => <li key={g.slug}><button className="btn ghost small" onClick={() => void update({ games: p.games.filter((x) => x.slug !== g.slug).map((x) => x.slug) })}>Remove {g.title}</button></li>)}</ul>
        </details>
      )}
    </>
  );
}
