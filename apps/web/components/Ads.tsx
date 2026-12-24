'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, getMe } from '@/lib/client-api';

/** What the decision endpoint returns. All ads are our own house promotions for now (MON-001). */
interface Ad { viewId: string; format: 'banner' | 'native' | 'interstitial' | 'rewarded'; title: string; body: string; link: string; label: string; durationS: number; reward: { xp: number; note: string } | null }
type Decision = { ad: Ad | null; reason?: string };

const decide = (placement: Ad['format'], game?: string) =>
  api<Decision>(`/ads/decision?placement=${placement}${game ? `&game=${game}` : ''}&page=${encodeURIComponent(location.pathname)}`).catch(() => ({ ad: null }) as Decision);
const send = (viewId: string, type: 'impression' | 'click' | 'complete') =>
  api<{ counted: boolean; xp?: number; reason?: string }>('/ads/events', { method: 'POST', body: { viewId, type } });

/** Counts an impression only once at least half of the ad has been on screen for a second. */
function useImpression(ad: Ad | null) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!ad || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sent = false;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && !sent) timer = setTimeout(() => { sent = true; send(ad.viewId, 'impression').catch(() => undefined); io.disconnect(); }, 1000);
      else clearTimeout(timer);
    }, { threshold: 0.5 });
    io.observe(el);
    return () => { io.disconnect(); clearTimeout(timer); };
  }, [ad]);
  return ref;
}

/** A clearly labelled banner or "sponsored" card (MON-001). Renders nothing when ads are off or the player is not eligible. */
export function AdSlot({ format, game }: { format: 'banner' | 'native'; game?: string }) {
  const [ad, setAd] = useState<Ad | null>(null);
  useEffect(() => { decide(format, game).then((d) => setAd(d.ad)); }, [format, game]);
  const ref = useImpression(ad);
  if (!ad) return null;
  return (
    <aside ref={ref as React.RefObject<HTMLElement>} className="card ad" data-testid={`ad-${format}`} aria-label="Advertisement" style={{ borderStyle: 'dashed' }}>
      <span className="badge" title="This is an advertisement for something on this site">{format === 'native' ? 'Sponsored' : ad.label}</span>{' '}
      <strong>{ad.title}</strong>
      {ad.body && <p className="small" style={{ margin: '4px 0' }}>{ad.body}</p>}
      <Link className="small" href={ad.link} onClick={() => { send(ad.viewId, 'click').catch(() => undefined); }}>Find out more</Link>{' '}
      <Link className="small muted" href="/privacy-choices">Why am I seeing this?</Link>
    </aside>
  );
}

/** A full-screen ad between runs only, never during play, with a visible countdown to close (MON-001). */
export function InterstitialAds({ game }: { game?: string }) {
  const [ad, setAd] = useState<Ad | null>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const onScore = async () => {
      const last = Number(sessionStorage.getItem('h5adgap') ?? 0);
      if (Date.now() - last < 5 * 60_000) return; // keep a gap even when the server cannot count for us
      const d = await decide('interstitial', game);
      if (!d.ad) return;
      sessionStorage.setItem('h5adgap', String(Date.now()));
      setAd(d.ad);
      setLeft(d.ad.durationS);
      send(d.ad.viewId, 'impression').catch(() => undefined);
    };
    window.addEventListener('h5:score', onScore);
    return () => window.removeEventListener('h5:score', onScore);
  }, [game]);
  useEffect(() => {
    if (!ad || left <= 0) return;
    const t = setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [ad, left]);
  if (!ad) return null;
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="ad-int-h" data-testid="ad-interstitial" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', display: 'grid', placeItems: 'center', zIndex: 50 }}>
      <div className="card" style={{ maxWidth: 420 }}>
        <span className="badge">{ad.label}</span>
        <h2 id="ad-int-h">{ad.title}</h2>
        <p>{ad.body}</p>
        <p><Link href={ad.link} onClick={() => { send(ad.viewId, 'click').catch(() => undefined); setAd(null); }}>Find out more</Link></p>
        <button className="btn" disabled={left > 0} onClick={() => setAd(null)} autoFocus={left <= 0}>{left > 0 ? `Close in ${left}` : 'Close'}</button>
      </div>
    </div>
  );
}

/** Opt-in rewarded ad: watch to the end for a small XP bonus. Clicking the ad earns nothing (MON-002). */
export function RewardedOffer({ game }: { game?: string }) {
  const [state, setState] = useState<'idle' | 'watching' | 'done'>('idle');
  const [ad, setAd] = useState<Ad | null>(null);
  const [offer, setOffer] = useState(false);
  const [left, setLeft] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    getMe().then(async (me) => {
      if (!me || me.kind === 'guest') return;
      const s = await api<{ shown: boolean }>('/me/ads').catch(() => ({ shown: false }));
      if (s.shown) setOffer(true);
    });
  }, []);
  useEffect(() => {
    if (state !== 'watching' || !ad) return;
    if (left <= 0) {
      send(ad.viewId, 'complete').then((r) => { setMsg(r.xp ? `Thanks for watching. +${r.xp} XP added.` : r.reason === 'daily reward limit reached' ? 'Thanks for watching. You have had today’s rewards already.' : 'Thanks for watching.'); })
        .catch((e) => setMsg(e instanceof Error ? e.message : 'Something went wrong.'))
        .finally(() => { setState('done'); setAd(null); });
      return;
    }
    const t = setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [state, left, ad]);
  if (!offer) return null;
  async function start() {
    setMsg(null);
    const d = await decide('rewarded', game);
    if (!d.ad) { setMsg(d.reason === 'cap' ? 'You have had today’s rewarded ads. Come back tomorrow.' : 'No rewarded ad right now.'); return; }
    await send(d.ad.viewId, 'impression').catch(() => undefined);
    setAd(d.ad); setLeft(d.ad.durationS); setState('watching');
  }
  return (
    <section className="card" data-testid="rewarded-offer" aria-labelledby="rw-h">
      <h2 id="rw-h">Bonus XP</h2>
      {state === 'watching' && ad ? (
        <div role="region" aria-label="Advertisement">
          <span className="badge">{ad.label}</span> <strong>{ad.title}</strong>
          <p className="small">{ad.body}</p>
          <p className="small muted" role="timer">Reward in {left} s. {ad.reward?.note}</p>
          <button className="btn ghost" onClick={() => { setState('idle'); setAd(null); setMsg('Stopped. No reward this time.'); }}>Stop watching</button>
        </div>
      ) : (
        <>
          <p className="small">Optional: watch a short ad to the end for bonus XP. Never coins, never needed to play.</p>
          <button className="btn" onClick={start}>Watch an ad for XP</button>
        </>
      )}
      {msg && <p className="notice" role="status">{msg}</p>}
    </section>
  );
}
