import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import type { HomeSection } from '@/lib/types';
import { Rail } from '@/components/GameCard';
import { ContinuePlaying } from '@/components/ContinuePlaying';
import { LiveNow } from '@/components/LiveNow';
import { PersonalRails } from '@/components/PersonalRails';
import { Banners, type Banner } from '@/components/Banners';
import { BRAND } from '@/lib/config';
import { GameOfTheDay } from '@/components/GameOfTheDay';
import { AdSlot } from '@/components/Ads';

export const revalidate = 30;

const MOODS = [['relax', '😌 Relax'], ['focus', '🎯 Focus'], ['brain', '🧠 Brain'], ['excitement', '⚡ Excitement'], ['competition', '🏆 Compete'], ['family', '👪 Family']] as const;
const TIMES = [[1, '1 min'], [3, '3 min'], [5, '5 min'], [15, '15 min']] as const;

export default async function Home() {
  let sections: HomeSection[] = [];
  let failed = false;
  try { sections = (await getJson<{ sections: HomeSection[] }>('/home')).sections; } catch { failed = true; }
  const banners = await getJson<{ items: Banner[] }>('/banners', 10).then((r) => r.items).catch(() => [] as Banner[]);
  const featured = sections.find((s) => s.key === 'featured')?.games[0];
  // DIS-025: developers picked by staff (verified only); hidden when there are none.
  const devs = await getJson<{ items: { slug: string; displayName: string; bio: string; games: number }[] }>('/developers?featured=true', 60).then((r) => r.items).catch(() => []);
  return (
    <>
      <Banners initial={banners} />
      <section className="hero">
        <div>
          <h1>Play something great in seconds.</h1>
          <p>{BRAND} is home to original browser games with fair, verified leaderboards. No downloads, no sign-up needed.</p>
          <div className="row">
            {featured && <Link className="btn" href={`/game/${featured.slug}`}>▶ Play {featured.title}</Link>}
            <Link className="btn secondary" href="/daily">Today&apos;s challenges</Link>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {featured && <img src={featured.thumbnailUrl} alt="" width={400} height={300} />}
      </section>

      <section className="section" aria-labelledby="smart-play">
        <h2 id="smart-play">Smart Play: what fits right now?</h2>
        <div className="chips" style={{ marginBottom: 10 }}>
          <span className="muted small" style={{ alignSelf: 'center' }}>I have</span>
          {TIMES.map(([m, l]) => <Link key={m} className="chip" href={`/games?maxMinutes=${m}`}>{l}</Link>)}
        </div>
        <div className="chips">
          <span className="muted small" style={{ alignSelf: 'center' }}>I want to</span>
          {MOODS.map(([m, l]) => <Link key={m} className="chip" href={`/games?mood=${m}`}>{l}</Link>)}
          <Link className="chip" href="/games?accessibility=keyboard-only">⌨ Keyboard only</Link>
          <Link className="chip" href="/games?accessibility=one-hand">✋ One hand</Link>
          <Link className="chip" href="/surprise">🎁 Surprise me</Link>
        </div>
      </section>

      <ContinuePlaying />
      <LiveNow />
      <PersonalRails />

      {failed && <div className="notice warn" role="alert">We couldn&apos;t load games right now. Please refresh in a moment.</div>}
      {sections.filter((s) => s.kind === 'game-of-the-day').map((s) => <GameOfTheDay key={s.key} section={s} />)}
      <AdSlot format="banner" />
      {sections.filter((s) => s.kind !== 'continue' && s.kind !== 'game-of-the-day').map((s) => (
        <Rail key={s.key} title={s.title} games={s.games} href={s.kind === 'daily' ? '/daily' : s.kind === 'collection' ? '/collections' : s.kind === 'top-rated' ? '/games?sort=rating' : '/games'} />
      ))}
      {devs.length > 0 && (
        <section className="section" aria-labelledby="feat-devs">
          <div className="section-head"><h2 id="feat-devs">Featured developers</h2></div>
          <ul className="grid">{devs.map((d) => <li key={d.slug} className="card"><Link href={`/developers/${d.slug}`}><strong>{d.displayName}</strong></Link><p className="small muted">{d.bio || `${d.games} game${d.games === 1 ? '' : 's'}`}</p></li>)}</ul>
        </section>
      )}
    </>
  );
}
