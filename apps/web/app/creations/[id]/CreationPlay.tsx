'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, getMe } from '@/lib/client-api';
import { GAMES_ORIGIN } from '@/lib/config';
import { Player } from '@/components/Player';
import { ReportContent } from '@/components/ReportContent';
import { CREATION_CAPS, CREATION_PLAYERS, STATUS_TEXT } from '../../create/creations';

interface C { id: string; kind: 'level' | 'mini'; title: string; author: string; status: string; mine: boolean; plays: number }
const SAVED: Record<string, string> = { private: 'Saved. Only you can play it. Share it from the editor when you are ready.', pending: 'Saved and sent to a moderator. You can play it while you wait.' };

export function CreationPlay({ id }: { id: string }) {
  const [c, setC] = useState<C | null>(null);
  const [err, setErr] = useState('');
  const [player, setPlayer] = useState(false);
  const saved = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('saved') : null;
  useEffect(() => {
    void getMe().then((me) => setPlayer(me?.kind === 'player'));
    void api<C>(`/creations/${id}`).then(setC).catch(() => setErr('This creation is not available. It may be private, waiting for a moderator, or removed.'));
  }, [id]);
  if (err) return <div className="stack"><h1>Not available</h1><p className="notice">{err}</p><Link href="/creations">See player creations</Link></div>;
  if (!c) return null;
  const p = CREATION_PLAYERS[c.kind];
  return (
    <div className="stack">
      <h1>{c.title}</h1>
      <p className="muted">{c.kind === 'level' ? 'A Prism Breaker level' : 'A mini game'} by {c.author} · {c.plays} plays{c.status !== 'approved' ? ` · ${STATUS_TEXT[c.status]}` : ''}</p>
      {saved && SAVED[saved] && <p className="notice" role="status">{SAVED[saved]}</p>}
      <p className="small muted">Made by a player. Not ranked and no rewards.</p>
      <Player slug={p.slug} title={c.title} entryUrl={p.entryUrl.replace(/^https?:\/\/[^/]+/, GAMES_ORIGIN)} gamesOrigin={GAMES_ORIGIN} orientation="portrait" capabilities={CREATION_CAPS} initialMode="practice" creationId={c.id} />
      <div className="row">
        {c.mine && c.status !== 'hidden' && <Link className="btn ghost small" href={`/create/${c.kind}?id=${c.id}`}>Edit</Link>}
        {!c.mine && c.status === 'approved' && player && <ReportContent kind="creation" id={c.id} />}
        <Link href="/creations">More player creations</Link>
      </div>
    </div>
  );
}
