'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { GameCard } from '@/lib/types';
import { Player } from './Player';
import { PadPairing } from './PadPairing';

/**
 * Big-screen grid for TV and kiosk modes (MKT-010): large tiles, arrow keys (and TV remotes, which send arrow keys)
 * move between them, Enter opens one.
 */
export function BigGrid({ games, base, label }: { games: GameCard[]; base: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    (el.querySelector('a') as HTMLElement | null)?.focus();
    const key = (e: KeyboardEvent) => {
      const tiles = [...el.querySelectorAll<HTMLAnchorElement>('a')];
      const i = tiles.indexOf(document.activeElement as HTMLAnchorElement);
      if (i < 0) return;
      const cols = Math.max(1, Math.round(el.clientWidth / (tiles[0]!.offsetWidth || 1)));
      const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
      const d = step[e.key]; if (d === undefined) return;
      const rtl = document.documentElement.dir === 'rtl' && Math.abs(d) === 1 ? -1 : 1;
      const next = tiles[i + d * rtl];
      if (next) { e.preventDefault(); next.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <div ref={ref} className="big-grid" role="list" aria-label={label}>
      {games.map((g) => (
        <a key={g.slug} role="listitem" className="big-tile" href={`${base}/${g.slug}`}>
          <img src={g.thumbnailUrl} alt="" />
          <span>{g.title}</span>
        </a>
      ))}
    </div>
  );
}

type G = { slug: string; title: string; entryUrl: string; gamesOrigin: string; orientation: string; capabilities: string[] };
/** Full-screen practice play for TV and kiosk. Kiosk mode returns to the grid after a while with no input. */
export function BigPlay({ game, back, idleSeconds }: { game: G; back: string; idleSeconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') router.push(back); };
    window.addEventListener('keydown', esc);
    if (!idleSeconds) return () => window.removeEventListener('keydown', esc);
    let t = window.setTimeout(() => router.push(back), idleSeconds * 1000);
    const reset = () => { window.clearTimeout(t); t = window.setTimeout(() => router.push(back), idleSeconds * 1000); };
    const evs = ['pointerdown', 'keydown', 'touchstart', 'blur'] as const;
    evs.forEach((ev) => window.addEventListener(ev, reset));
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', esc); evs.forEach((ev) => window.removeEventListener(ev, reset)); };
  }, [back, idleSeconds, router]);
  return (
    <div className="big-play stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <a className="btn" href={back}>← All games</a>
        {idleSeconds ? <span className="small muted">Returns to all games after {Math.round(idleSeconds / 60)} minutes without play.</span> : <span className="small muted">Press Back or Escape for all games</span>}
      </div>
      {!idleSeconds && <PadPairing />}
      <Player slug={game.slug} title={game.title} entryUrl={game.entryUrl} gamesOrigin={game.gamesOrigin} orientation={game.orientation} capabilities={game.capabilities} initialMode="practice" />
    </div>
  );
}
