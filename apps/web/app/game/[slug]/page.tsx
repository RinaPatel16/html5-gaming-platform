import type { Metadata } from 'next';
import Link from 'next/link';
import { RateGame } from '@/components/RateGame';
import { Reviews } from '@/components/Reviews';
import { MediaShare } from '@/components/MediaShare';
import { FollowButtons } from '@/components/FollowButtons';
import { AddToPlaylist } from '@/components/AddToPlaylist';
import { Handoff } from '@/components/Handoff';
import { Fragment } from 'react';
import { notFound } from 'next/navigation';
import { getJson, NotFoundError } from '@/lib/server-api';
import type { GameDetail } from '@/lib/types';
import { Player } from '@/components/Player';

/** The developer's own statement about AI use (charter: AI-generated content is labelled). */
import { AI_TEXT as AI_LABEL } from '@/components/GameCard';
import { Devlogs, QualityScore } from './DevExtras';
import { AdSlot, InterstitialAds, RewardedOffer } from '@/components/Ads';
import { Leaderboard } from '@/components/Leaderboard';
import { ReportForm } from '@/components/ReportForm';
import { guideFor } from '@/lib/guides';
import { RoomLauncher } from '@/components/RoomLauncher';
import { getLocale } from '@/lib/locale-server';
import { dirOf, translator } from '@/lib/i18n';
import { ResetGameProgress } from '@/components/ResetGameProgress';
import { SaveSlots } from '@/components/SaveSlots';
import { SaveOffline } from '@/components/OfflineVault';
import { FavButton } from '@/components/FavButton';
import { Rail } from '@/components/GameCard';
import { SITE_URL } from '@/lib/config';
import { alt } from '@/lib/locale-server';

export const revalidate = 60;

async function load(slug: string): Promise<GameDetail | null> {
  try { return await getJson<GameDetail>(`/games/${encodeURIComponent(slug)}`, 60); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const g = await load((await params).slug);
  if (!g) return { title: 'Game not found' };
  return {
    title: `${g.title}: play free online`, description: g.shortDescription,
    alternates: await alt(`/game/${g.slug}`),
    openGraph: { title: g.title, description: g.shortDescription, images: [{ url: g.thumbnailUrl, width: 400, height: 300 }], type: 'website' },
  };
}

const ACCESS_LABEL: Record<string, string> = { 'keyboard-only': 'Keyboard only', 'one-hand': 'One-handed', 'reduced-motion': 'Reduced motion', 'colour-friendly': 'Colour-friendly', 'no-time-pressure': 'No time pressure', 'screen-reader-friendly': 'Screen-reader friendly' };

export default async function GamePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ mode?: string; level?: string }> }) {
  const g = await load((await params).slug);
  if (!g) notFound();
  const locale = await getLocale(); const tr = translator(locale);
  const langs = g.languages ?? ['en'];
  const langNames = langs.map((l) => { try { return new Intl.DisplayNames([locale], { type: 'language' }).of(l) ?? l; } catch { return l; } });
  const { mode, level } = await searchParams;
  // PLY-028: ?level=N deep links open practice at that level, where the game allows it.
  const startLevel = level && /^\d{1,4}$/.test(level) && Number(level) >= 1 && Number(level) <= 1000 ? Number(level) : undefined;
  const initialMode = startLevel ? 'practice' : mode === 'daily' || mode === 'practice' || mode === 'weekly' || mode === 'monthly' ? mode : 'ranked';
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'VideoGame', name: g.title, description: g.shortDescription, url: `${SITE_URL}/game/${g.slug}`,
    image: g.thumbnailUrl, genre: g.categories, gamePlatform: 'Web browser', applicationCategory: 'Game', operatingSystem: 'Any',
    author: { '@type': 'Organization', name: g.developer }, datePublished: g.releaseDate, isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <nav aria-label="Breadcrumb" className="small muted" style={{ marginBottom: 8 }}>
        <Link href="/">Home</Link> › {g.categories[0] && <><Link href={`/category/${g.categories[0]}`}>{g.categories[0]}</Link> › </>}{g.title}
      </nav>
      <div className="game-layout">
        <div className="stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h1 style={{ margin: 0 }}>{g.title}</h1>
            <div className="row"><FavButton slug={g.slug} title={g.title} inline /><FollowButtons slug={g.slug} title={g.title} developer={g.developer} /><AddToPlaylist slug={g.slug} title={g.title} /></div>
            {g.badges.includes('provider-ads') && <p className="muted small">This game&apos;s publisher shows its own ads inside the game. We don&apos;t add any more on top.</p>}
          </div>
          <Player slug={g.slug} title={g.title} entryUrl={g.entryUrl} gamesOrigin={g.gamesOrigin} orientation={g.orientation} capabilities={g.capabilities} initialMode={initialMode} startLevel={startLevel} build={g.build} />
          {g.slug === 'prism-breaker' && <p className="notice">Players make their own Prism Breaker levels. <Link href="/creations?kind=level">Play player-made levels</Link> or <Link href="/create/level">make one</Link>.</p>}
          <section className="card">
            <h2>About {g.title}</h2>
            <p>{g.description}</p>
            <h3 id="how-to-play">How to play</h3>
            <p>{g.howToPlay}</p>
            <h3>Controls</h3>
            <dl className="kv">{Object.entries(g.controls).map(([k, v]) => <Fragment key={k}><dt>{k[0]!.toUpperCase() + k.slice(1)}</dt><dd>{v}</dd></Fragment>)}</dl>
          </section>
          {((g.screenshots?.length ?? 0) > 0 || g.trailer) && (
            <section className="card" aria-labelledby="media-h">
              <h2 id="media-h">Screenshots</h2>
              {g.trailer && <video controls preload="none" src={g.trailer.url} aria-label={g.trailer.alt} style={{ width: '100%', borderRadius: 8, marginBottom: 8 }} />}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <div className="shots">{(g.screenshots ?? []).map((m) => <img key={m.url} src={m.url} alt={m.alt} loading="lazy" decoding="async" />)}</div>
            </section>
          )}
          <RateGame slug={g.slug} initial={g.rating ?? { likes: 0, dislikes: 0, total: 0, likedPercent: null }} />
          {(g.updates?.length ?? 0) > 0 && (
            <section className="card" aria-labelledby="updates-h" data-testid="updates">
              <h2 id="updates-h">What&apos;s new</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>{g.updates!.map((u) => <li key={u.version}><b>Version {u.version}</b> <span className="muted small">({u.publishedAt.slice(0, 10)})</span>: {u.notes}</li>)}</ul>
            </section>
          )}
          {g.achievements.length > 0 && (
            <section className="card">
              <h2>Achievements</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>{g.achievements.map((a) => <li key={a.id}><b>{a.name}</b>: {a.description} <span className="muted small">(+{a.xp} XP)</span></li>)}</ul>
            </section>
          )}
          {g.capabilities.includes('multiplayer') && <RoomLauncher slug={g.slug} title={g.title} />}
          {g.source === 'developer' && <Devlogs slug={g.slug} />}
          {guideFor(g.slug) && <p><Link href={`/guides/${g.slug}`}>How to play {g.title}: rules, scoring and tips</Link></p>}
          <p><Link href={`/forums/tips?game=${g.slug}`}>Tips from other players</Link> · <Link href={`/forums/game-talk?game=${g.slug}`}>Talk about {g.title}</Link></p>
          <ReportForm slug={g.slug} />
          <div><ResetGameProgress slug={g.slug} title={g.title} /></div>
          {g.capabilities.includes('save') && <SaveSlots slug={g.slug} title={g.title} />}
          <div><SaveOffline slug={g.slug} title={g.title} /></div>
          <Handoff slug={g.slug} title={g.title} levels={g.capabilities.includes('levels')} />
          <Reviews slug={g.slug} />
          <MediaShare slug={g.slug} title={g.title} />
        </div>
        <aside className="stack">
          <InterstitialAds game={g.slug} />
          <RewardedOffer game={g.slug} />
          <AdSlot format="native" game={g.slug} />
          <QualityScore slug={g.slug} />
          <Leaderboard slug={g.slug} hasDaily={g.capabilities.includes('daily')} variants={g.variants ?? ['standard']} defaultVariant={g.defaultVariant ?? 'standard'} />
          <section className="card">
            <h2>Game info</h2>
            <dl className="kv">
              <dt>Developer</dt><dd>{g.developerInfo?.profileSlug ? <Link href={`/developers/${g.developerInfo.profileSlug}`}>{g.developer}</Link> : g.developer}</dd>
              {g.aiDisclosure && <><dt>AI use</dt><dd data-testid="ai-disclosure">{AI_LABEL[g.aiDisclosure]}{g.developerInfo?.aiNotes ? `: ${g.developerInfo.aiNotes}` : ''}</dd></>}
              <dt>Released</dt><dd>{g.releaseDate}</dd>
              <dt>Session</dt><dd>About {g.sessionMinutes} min</dd>
              <dt>Difficulty</dt><dd>{g.difficulty}</dd>
              <dt>Devices</dt><dd>{g.devices.join(', ')}</dd>
              <dt>Controls</dt><dd>{g.inputs.join(', ')}</dd>
              <dt>Orientation</dt><dd>{g.orientation === 'any' ? 'Any' : g.orientation}</dd>
              <dt>{tr('game.languages')}</dt><dd data-testid="game-languages" lang={locale} dir={dirOf(locale)}>{langNames.join(', ')}{!langs.includes(locale) && <span className="small muted"> ({tr('game.notInYourLanguage', { langs: langNames.join(', ') })})</span>}</dd>
              <dt>Download</dt><dd>{g.sizeKb > 0 ? `${g.sizeKb} KB (measured)` : 'Not measured yet'}</dd>
              <dt>Scores</dt><dd>{g.verification === 'replay' ? 'Verified by replay' : g.verification === 'plausibility' ? 'Plausibility-checked' : 'Not verified'}</dd>
              <dt>Age</dt><dd>{g.ageRating === 'all' ? 'All ages' : g.ageRating}</dd>
              <dt>Players</dt><dd>{g.players === 'single' || !g.players ? 'Single player' : g.players === 'local-multi' ? 'Multiplayer (same device)' : 'Online multiplayer'}</dd>
              {g.seriesInfo && <><dt>Series</dt><dd><Link href={`/series/${g.seriesInfo.slug}`}>{g.seriesInfo.title}</Link></dd></>}
              {g.exclusive && <><dt>Available</dt><dd>Only on this site</dd></>}
            </dl>
            {g.accessibility.length > 0 && <><h3 style={{ marginTop: 14 }}>Accessibility</h3><div className="chips">{g.accessibility.map((a) => <Link key={a} className="chip" href={`/games?accessibility=${a}`}>{ACCESS_LABEL[a] ?? a}</Link>)}</div></>}
            <h3 style={{ marginTop: 14 }}>Tags</h3>
            <div className="chips">{g.categories.map((c) => <Link key={c} className="chip" href={`/category/${c}`}>{c}</Link>)}</div>
          </section>
        </aside>
      </div>
      {g.related.length > 0 && <div style={{ marginTop: 32 }}><Rail title="You might also like" games={g.related} /></div>}
    </>
  );
}
