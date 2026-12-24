import Link from 'next/link';
import type { GameCard as Game } from '@/lib/types';
import { FavButton } from './FavButton';
import { ThumbTestImg } from './ThumbTestImg';

/** GD-020: what the AI-use statement means, in plain words. */
export const AI_TEXT = { none: 'No AI-generated content', assets: 'Some art, sound or text made with AI tools', code: 'Some code written with AI tools', 'assets-and-code': 'Art, sound, text and code partly made with AI tools' } as const;

const DEVICE_ICON: Record<string, string> = { desktop: '🖥', mobile: '📱', tablet: '📲' };

/** Game card: only real metadata is shown (no fake ratings or play counts). */
export function GameCard({ game, priority = false }: { game: Game; priority?: boolean }) {
  return (
    <article className="game-card">
      <Link href={`/game/${game.slug}`} style={{ textDecoration: 'none' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <span className="thumb-wrap">
          {game.thumbTest ? <ThumbTestImg test={game.thumbTest} urlA={game.thumbnailUrl} priority={priority} /> : <img className="thumb" src={game.thumbnailUrl} alt="" width={400} height={300} loading={priority ? 'eager' : 'lazy'} decoding="async" />}
          {/* Hover/focus preview (DIS-031): a real screenshot of the game, loaded lazily. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {game.previewUrl && <img className="thumb preview" src={game.previewUrl} alt="" width={400} height={300} loading="lazy" decoding="async" />}
        </span>
        <div className="body">
          <span className="title">{game.title}<span className="sr-only">. {game.shortDescription}</span></span>
          <span className="meta">
            <span>⏱ {game.sessionMinutes} min</span>
            <span aria-label={`Works on ${game.devices.join(', ')}`}>{game.devices.map((d) => DEVICE_ICON[d]).join(' ')}</span>
            {game.orientation !== 'any' && <span>{game.orientation === 'portrait' ? '▯ portrait' : '▭ landscape'}</span>}
            {game.verification === 'replay' && <span title="Scores are verified by replay">✓ fair scores</span>}
            {game.aiDisclosure && game.aiDisclosure !== 'none' && <span title={AI_TEXT[game.aiDisclosure]}>✦ AI-assisted</span>}
            {game.rating?.likedPercent != null && <span title={`${game.rating.total} player ratings`}>👍 {game.rating.likedPercent}%</span>}
          </span>
          {(game.reason || game.note) && <span className="small muted reason">{game.reason ?? game.note}</span>}
        </div>
      </Link>
      {game.badges.length > 0 && (
        <div className="badges">
          {game.badges.filter((b) => b !== 'original' && b !== 'provider-ads' && b !== 'premium').slice(0, 2).map((b) => <span key={b} className="badge">{b}</span>)}
          {game.badges.includes('provider-ads') && <span className="badge" title="This game's publisher shows its own ads inside the game">Ads by publisher</span>}
          {game.badges.includes('premium') && <span className="badge" title="Included with Premium">Premium</span>}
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
