'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';

let cache: Promise<{ kind: string; target: string }[]> | null = null;
const loadFollows = () => (cache ??= api<{ follows: { kind: string; target: string }[] }>('/me/follows').then((r) => r.follows).catch(() => []));

/** Follow a game for update notes, or its developer for new releases (GD-018). Registered players only. */
export function FollowButtons({ slug, title, developer }: { slug: string; title: string; developer: string }) {
  const [player, setPlayer] = useState<boolean | null>(null);
  const [on, setOn] = useState({ game: false, developer: false });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    getMe().then((u) => {
      setPlayer(u?.kind === 'player');
      if (u?.kind === 'player') loadFollows().then((f) => setOn({ game: f.some((x) => x.kind === 'game' && x.target === slug), developer: f.some((x) => x.kind === 'developer' && x.target === developer) }));
    });
  }, [slug, developer]);
  if (player === null) return null;
  if (!player) return <Link className="btn ghost small" href={`/register?next=/game/${slug}`}>Follow for updates</Link>;
  const toggle = async (kind: 'game' | 'developer') => {
    try {
      await api('/follows', { method: 'PUT', body: { kind, target: kind === 'game' ? slug : developer, follow: !on[kind] } });
      cache = null;
      setOn({ ...on, [kind]: !on[kind] });
      setMsg(!on[kind] ? (kind === 'game' ? `We'll tell you when ${title} is updated.` : `We'll tell you when ${developer} releases a new game.`) : null);
    } catch (e) { setMsg((e as ApiError).message); }
  };
  return (
    <>
      <button className="btn ghost small" aria-pressed={on.game} onClick={() => void toggle('game')}>{on.game ? '✓ Following game' : 'Follow game'}</button>
      <button className="btn ghost small" aria-pressed={on.developer} onClick={() => void toggle('developer')}>{on.developer ? `✓ Following ${developer}` : `Follow ${developer}`}</button>
      {msg && <span className="small muted" role="status">{msg}</span>}
    </>
  );
}
