'use client';
import { useEffect } from 'react';
import { Player } from '@/components/Player';
import { api } from '@/lib/client-api';

type G = { slug: string; title: string; entryUrl: string; gamesOrigin: string; orientation: string; capabilities: string[] };
const count = (publisher: string, game: string, kind: 'embed_load' | 'play_start') => void api(`/embed/${publisher}/events`, { method: 'POST', body: { game, kind } }).catch(() => undefined);

/** The normal player in practice mode, plus anonymous counts for the partner's analytics. */
export function EmbedPlayer({ publisher, game }: { publisher: string; game: G }) {
  useEffect(() => { count(publisher, game.slug, 'embed_load'); }, [publisher, game.slug]);
  return <Player slug={game.slug} title={game.title} entryUrl={game.entryUrl} gamesOrigin={game.gamesOrigin} orientation={game.orientation} capabilities={game.capabilities} initialMode="practice" onLoadResult={(ok) => { if (ok) count(publisher, game.slug, 'play_start'); }} />;
}
