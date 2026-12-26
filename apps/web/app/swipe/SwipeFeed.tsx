'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { GameCard, GameDetail } from '@/lib/types';
import { api } from '@/lib/client-api';
import { Player } from '@/components/Player';

/**
 * DIS-042 Swipe to Play (optional): one game per screen, flick or use the arrow keys to move, press Play to play it
 * right there. Only the game on screen loads; nothing plays by itself, and there is no endless feed: 20 games, then a
 * link to the full list.
 */
export function SwipeFeed({ games }: { games: GameCard[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState<GameDetail | null>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && e.intersectionRatio > 0.6) setActive(Number((e.target as HTMLElement).dataset.i)); }, { root: el, threshold: [0.6] });
    el.querySelectorAll('[data-i]').forEach((x) => io.observe(x));
    return () => io.disconnect();
  }, [games.length]);
  useEffect(() => { setPlaying(null); }, [active]);
  const go = (i: number) => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-i="${Math.max(0, Math.min(games.length, i))}"]`);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Scroll the feed only: scrollIntoView would also move the page and slide the card under the sticky header.
    if (el && ref.current) ref.current.scrollTo({ top: el.offsetTop, behavior: reduced ? 'auto' : 'smooth' });
    el?.focus({ preventScroll: true });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (playing) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'j') { e.preventDefault(); go(active + 1); }
    if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'k') { e.preventDefault(); go(active - 1); }
  };
  const start = async (g: GameCard, i: number) => {
    if (i !== active) { setActive(i); go(i); } // Play on a card that is only partly on screen brings it fully into view first
    setPlaying(await api<GameDetail>(`/games/${g.slug}`));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h1 className="sr-only">Swipe to play</h1>
      <p className="small muted" style={{ margin: 0 }}>Swipe up or press ↓ for the next game. <Link href="/games">See all games as a list</Link></p>
      <div ref={ref} className="swipe-feed" onKeyDown={onKey} data-testid="swipe-feed" role="feed" aria-label="Games, one at a time" aria-busy="false"
        style={{ position: 'relative', height: 'min(80vh, 760px)', overflowY: 'auto', scrollSnapType: 'y mandatory', borderRadius: 16, background: 'var(--card)' }}>
        {games.map((g, i) => (
          <article key={g.slug} data-i={i} tabIndex={0} aria-posinset={i + 1} aria-setsize={games.length + 1} aria-labelledby={`sw-${g.slug}`}
            style={{ height: '100%', scrollSnapAlign: 'start', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 16, textAlign: 'center' }}>
            {playing && active === i ? (
              <div style={{ width: '100%' }}><Player slug={playing.slug} title={playing.title} entryUrl={playing.entryUrl} gamesOrigin={playing.gamesOrigin} orientation={playing.orientation} capabilities={playing.capabilities} initialMode="practice" /></div>
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={g.previewUrl ?? g.thumbnailUrl} alt="" loading={i < 2 ? 'eager' : 'lazy'} style={{ maxWidth: '100%', maxHeight: '45%', borderRadius: 12 }} />
                <h2 id={`sw-${g.slug}`} style={{ margin: 0 }}>{g.title}</h2>
                <p style={{ margin: 0, maxWidth: 420 }}>{g.shortDescription}</p>
                <p className="small muted" style={{ margin: 0 }}>About {g.sessionMinutes} min · {g.moods.join(', ')}</p>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <button className="btn" onClick={() => void start(g, i)}>▶ Play {g.title}</button>
                  <Link className="btn ghost" href={`/game/${g.slug}`}>Details</Link>
                </div>
              </>
            )}
          </article>
        ))}
        <article data-i={games.length} tabIndex={0} aria-posinset={games.length + 1} aria-setsize={games.length + 1} style={{ height: '100%', scrollSnapAlign: 'start', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <p>That&apos;s the lot for now. <Link href="/games">Browse every game</Link></p>
        </article>
      </div>
    </div>
  );
}
