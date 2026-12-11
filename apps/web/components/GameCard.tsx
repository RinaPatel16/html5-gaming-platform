import Link from 'next/link';
import type { GameCard as Game } from '@/lib/types';
import { FavButton } from './FavButton';

const DEVICE_ICON: Record<string, string> = { desktop: '🖥', mobile: '📱', tablet: '📲' };

/** Game card: only real metadata is shown (no fake ratings or play counts). */
export function GameCard({ game, priority = false }: { game: Game; priority?: boolean }) {
  return (
    <article className="game-card">
      <Link href={`/game/${game.slug}`} style={{ textDecoration: 'none' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="thumb" src={game.thumbnailUrl} alt="" width={400} height={300} loading={priority ? 'eager' : 'lazy'} decoding="async" />
        <div className="body">
          <span className="title">{game.title}<span className="sr-only">. {game.shortDescription}</span></span>
          <span className="meta">
            <span>⏱ {game.sessionMinutes} min</span>
            <span aria-label={`Works on ${game.devices.join(', ')}`}>{game.devices.map((d) => DEVICE_ICON[d]).join(' ')}</span>
            {game.orientation !== 'any' && <span>{game.orientation === 'portrait' ? '▯ portrait' : '▭ landscape'}</span>}
            {game.verification === 'replay' && <span title="Scores are verified by replay">✓ fair scores</span>}
          </span>
        </div>
      </Link>
      {game.badges.length > 0 && (
        <div className="badges">
          {game.badges.filter((b) => b !== 'original').slice(0, 2).map((b) => <span key={b} className="badge">{b}</span>)}
          {game.badges.includes('original') && <span className="badge original">Original</span>}
        </div>
      )}
      <FavButton slug={game.slug} title={game.title} />
    </article>
  );
}

export function GameGrid({ games, empty }: { games: Game[]; empty?: React.ReactNode }) {
  if (!games.length) return <div className="notice">{empty ?? 'No games match yet.'}</div>;
  return <div className="grid">{games.map((g, i) => <GameCard key={g.id} game={g} priority={i < 4} />)}</div>;
}

export function Rail({ title, games, href }: { title: string; games: Game[]; href?: string }) {
  return (
    <section className="section" aria-label={title}>
      <div className="section-head"><h2>{title}</h2>{href && <Link href={href} className="small">See all →</Link>}</div>
      <div className="rail">{games.map((g, i) => <GameCard key={g.id} game={g} priority={i < 3} />)}</div>
    </section>
  );
}
