'use client';
import Link from 'next/link';
import { ChangePasswordForm } from '@/components/PasswordForms';
import { PersonalisationSettings } from '@/components/PersonalisationSettings';
import { AccountSettings, AVATAR_EMOJI } from '@/components/AccountSettings';
import { PhoneSettings } from '@/components/Phone';
import { AdaptiveHelpToggle, ProfileLinks, ProfileShares } from '@/components/ProfileExtras';
import { Cosmetics } from '@/components/Cosmetics';
import { UncountedScores } from '@/components/UncountedScores';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, getMe, refreshMe, apiBase } from '@/lib/client-api';

import type { GameCard, User } from '@/lib/types';

interface ProfileData {
  user: { id: string; kind: string; username: string | null; displayName: string | null; createdAt: string; avatar?: string };
  xp: number; level: number; current: number; next: number;
  achievements: { id: string; name: string; description: string; xp: number; unlocked_at: string; game_slug: string | null }[];
  stats: { slug: string; title: string; plays: number; best: number | null; totalMinutes: number }[];
}
interface HistoryItem { id: string; slug: string; title: string; mode: string; status: string; score: number; integrity: string | null; assisted: boolean; finished_at: string }

export function Profile() {
  const router = useRouter();
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [p, setP] = useState<ProfileData | null>(null);
  const [favs, setFavs] = useState<GameCard[]>([]);
  const [recent, setRecent] = useState<GameCard[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [tab, setTab] = useState<'overview' | 'history' | 'privacy'>('overview');
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const u = await getMe();
    setMe(u);
    if (!u) return;
    const [pr, f, r, h] = await Promise.all([
      api<ProfileData>('/me/profile'), api<{ items: GameCard[] }>('/me/favourites'), api<{ items: GameCard[] }>('/me/recent'), api<{ items: HistoryItem[] }>('/me/history'),
    ]);
    setP(pr); setFavs(f.items); setRecent(r.items); setHistory(h.items);
  }
  useEffect(() => {
    void load();
    if (new URLSearchParams(window.location.search).get('tab') === 'privacy') setTab('privacy');
  }, []);

  if (me === undefined) return <div className="skeleton" style={{ height: 200 }} />;
  if (!me) return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h1>Your profile</h1>
      <p>Play any game and we&apos;ll keep your progress as a guest on this device. Create an account to keep it across devices.</p>
      <div className="row"><Link className="btn" href="/games">Find a game</Link><Link className="btn secondary" href="/login">Sign in</Link></div>
    </div>
  );
  if (!p) return <div className="skeleton" style={{ height: 200 }} />;
  const pct = Math.round(((p.xp - p.current) / Math.max(1, p.next - p.current)) * 100);
  const isGuest = me.kind === 'guest';

  async function logout(all = false) {
    await api(all ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
    refreshMe();
    router.push('/');
  }
  async function resetGuest() {
    if (!confirm('Delete all guest progress on this device? This cannot be undone.')) return;
    await api('/me/reset', { method: 'POST' });
    setMsg('Guest progress reset.');
    await load();
  }
  async function deleteAccount() {
    const pw = prompt('This permanently deletes your account. Enter your password to confirm:');
    if (!pw) return;
    try { await api('/me', { method: 'DELETE', body: { password: pw } }); refreshMe(); router.push('/'); }
    catch (e) { setMsg((e as Error).message); }
  }

  return (
    <div className="stack">
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ marginBottom: 4 }}>{isGuest ? 'Guest player' : p.user.displayName}</h1>
            <p className="muted" style={{ margin: 0 }}>{isGuest ? 'Progress is saved on this device only.' : `@${p.user.username}`}</p>
          </div>
          {isGuest ? <div className="row"><Link className="btn" href="/register">Save progress: create account</Link><Link className="btn secondary" href="/login">Sign in</Link></div>
            : <button className="btn ghost small" onClick={() => logout()}>Sign out</button>}
        </div>
        <div style={{ marginTop: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><b>Level {p.level}</b><span className="small muted">{p.xp} XP · {p.next - p.xp} XP to level {p.level + 1}</span></div>
          <div className="xpbar" role="progressbar" aria-label="Level progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
        </div>
      </div>
      {msg && <p className="notice" role="status">{msg}</p>}
      <div className="tabs" role="tablist">
        {(['overview', 'history', 'privacy'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'overview' ? 'Overview' : t === 'history' ? 'History' : 'Privacy & account'}</button>)}
      </div>
      {tab === 'overview' && (
        <>
          <Cosmetics avatar={AVATAR_EMOJI[p.user.avatar ?? 'star'] ?? '⭐'} />
          <ProfileLinks />
          <section className="card"><h2>Achievements ({p.achievements.length})</h2>
            {p.achievements.length ? <div className="chips">{p.achievements.map((a) => <span key={a.id} className="chip" title={a.description}>🏅 {a.name}</span>)}</div> : <p className="muted">Finish a game to earn your first achievement.</p>}
          </section>
          <section className="card"><h2>Statistics</h2>
            {p.stats.length ? (
              <table className="table"><thead><tr><th scope="col">Game</th><th scope="col">Plays</th><th scope="col">Best</th><th scope="col">Minutes</th></tr></thead>
                <tbody>{p.stats.map((s) => <tr key={s.slug}><td><Link href={`/game/${s.slug}`}>{s.title}</Link></td><td>{s.plays}</td><td>{s.best ?? '–'}</td><td>{s.totalMinutes}</td></tr>)}</tbody></table>
            ) : <p className="muted">No games finished yet.</p>}
          </section>
          <section className="card"><h2>Favourites</h2>
            {favs.length ? <div className="chips">{favs.map((g) => <Link key={g.slug} className="chip" href={`/game/${g.slug}`}>♥ {g.title}</Link>)}</div> : <p className="muted">Tap ♡ on any game to save it here.</p>}
          </section>
          <section className="card" id="recent"><h2>Recently played</h2>
            {recent.length ? <div className="chips">{recent.map((g) => <Link key={g.slug} className="chip" href={`/game/${g.slug}`}>▶ {g.title}</Link>)}</div> : <p className="muted">Nothing yet.</p>}
          </section>
          {isGuest ? <p className="small muted" id="scores">To ask for a review of a score that did not count, <Link href="/register">create a free account</Link> first.</p> : <UncountedScores />}
        </>
      )}
      {tab === 'history' && (
        <section className="card"><h2>Play history</h2>
          {history.length ? (
            <table className="table"><thead><tr><th scope="col">When</th><th scope="col">Game</th><th scope="col">Mode</th><th scope="col">Score</th><th scope="col">Status</th></tr></thead>
              <tbody>{history.map((h) => <tr key={h.id}><td>{new Date(h.finished_at).toLocaleString()}</td><td>{h.title}</td><td>{h.mode}</td><td>{h.score}</td>
                <td>{h.status === 'rejected' ? 'Not counted' : h.integrity === 'verified' ? '✓ verified' : h.integrity}{h.assisted ? ' · assisted' : ''}</td></tr>)}</tbody></table>
          ) : <p className="muted">No finished games yet.</p>}
        </section>
      )}
      {tab === 'privacy' && (
        <section className="card stack">
          <h2>Privacy &amp; account</h2>
          <p>We collect the minimum needed to run games and leaderboards. <Link href="/privacy">Read the privacy notice</Link>.</p>
          {!isGuest && <AccountSettings />}
          <PersonalisationSettings />
          <p className="small"><Link href="/privacy-choices">Cookie and privacy choices</Link></p>
          <div className="row">
            <a className="btn secondary" href={`${apiBase()}/api/v1/me/export`} download>Download my data</a>
            {isGuest && <button className="btn danger" onClick={resetGuest}>Reset guest progress</button>}
            {!isGuest && <button className="btn secondary" onClick={() => logout(true)}>Sign out everywhere</button>}
            {!isGuest && <button className="btn danger" onClick={deleteAccount}>Delete account</button>}
          </div>
          {!isGuest && <ChangePasswordForm />}
          {!isGuest && <PhoneSettings />}
          {!isGuest && <AdaptiveHelpToggle />}
          {!isGuest && <ProfileShares />}
        </section>
      )}
    </div>
  );
}
