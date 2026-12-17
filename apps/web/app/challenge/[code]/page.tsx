import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { Player } from '@/components/Player';
import { ChallengeBoard, type ChallengeView } from './ChallengeBoard';
import { SendToFriends } from './SendToFriends';

export const dynamic = 'force-dynamic';

async function load(code: string): Promise<{ c: ChallengeView; g: GameDetail } | null> {
  if (!/^[a-z2-9]{10}$/.test(code)) return null;
  try {
    const c = await getJson<ChallengeView>(`/challenges/${code}`, 0);
    const g = await getJson<GameDetail>(`/games/${encodeURIComponent(c.game.slug)}`, 60);
    return { c, g };
  } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const d = await load((await params).code);
  if (!d) return { title: 'Challenge not found', robots: { index: false } };
  return { title: `Beat ${d.c.target} in ${d.c.game.title}`, description: `${d.c.setBy} scored ${d.c.target} in ${d.c.game.title}. Play the same round and try to beat it.`, robots: { index: false } };
}

export default async function ChallengePage({ params }: { params: Promise<{ code: string }> }) {
  const d = await load((await params).code);
  if (!d) notFound();
  const { c, g } = d;
  return (
    <div className="game-layout">
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Friend challenge</p>
        <h1 style={{ margin: 0 }}>{c.isMine ? 'Your challenge' : `${c.setBy} challenges you`}: beat {c.target} in {g.title}</h1>
        <p className="muted" style={{ margin: 0 }}>
          Everyone who opens this link plays exactly the same round. Results here don&apos;t count for the main leaderboards.
        </p>
        {c.expired
          ? <div className="notice">This challenge has ended. <Link href={`/game/${g.slug}`}>Play {g.title}</Link> to set a new one.</div>
          : <Player slug={g.slug} title={g.title} entryUrl={g.entryUrl} gamesOrigin={g.gamesOrigin} orientation={g.orientation} capabilities={g.capabilities} initialMode="challenge" challengeCode={c.code} />}
      </div>
      <aside className="stack">
        <ChallengeBoard initial={c} />
        {!c.expired && <SendToFriends code={c.code} />}
        <p className="small muted">Open until {new Date(c.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. <Link href={`/game/${g.slug}`}>More about {g.title}</Link></p>
      </aside>
    </div>
  );
}
