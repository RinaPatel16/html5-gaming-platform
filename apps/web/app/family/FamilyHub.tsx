'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe, refreshMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Settings { dailyMinutes: number; bedtimeStart: number | null; bedtimeEnd: number | null; timezone: string; picksOnly: boolean }
interface Profile { id: string; name: string; avatar: string; ageBand: string; showOnLeaderboards: boolean; todayMinutes: number; settings: Settings; week: { slug: string; title: string; minutes: number }[] }
interface Family { profiles: Profile[]; picks: { slug: string; title: string }[]; pinSet: boolean; devices: { id: string; label: string; lastUsedAt: string | null; thisDevice: boolean }[]; limits: { profiles: number }; avatars: string[] }
interface DeviceProfiles { label: string; profiles: { id: string; name: string; avatar: string; parent: boolean; current: boolean }[] }
interface Limits { managed: boolean; minutesLeft?: number | null; dailyMinutes?: number; usedMinutes?: number; picksOnly?: boolean; picks?: { slug: string; title: string }[]; blocked?: string | null }
const ICON: Record<string, string> = { star: '⭐', rocket: '🚀', cat: '🐱', fox: '🦊', owl: '🦉', panda: '🐼', robot: '🤖', ghost: '👻', flower: '🌸', planet: '🪐', dragon: '🐉', whale: '🐳' };
const hours = Array.from({ length: 24 }, (_, h) => h);
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

/** Family Game Hub (UX-008) and the "Who's playing?" switcher for shared family devices (PLY-027). */
export function FamilyHub() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [fam, setFam] = useState<Family | null>(null);
  const [adult, setAdult] = useState(true);
  const [device, setDevice] = useState<DeviceProfiles | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [form, setForm] = useState({ name: '', avatar: 'star', birthYear: String(new Date().getFullYear() - 8) });
  const [pinForm, setPinForm] = useState({ pin: '', password: '' });
  const [pickSlug, setPickSlug] = useState('');
  const [games, setGames] = useState<{ slug: string; title: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const u = await getMe(); setMe(u);
    api<DeviceProfiles>('/family/device').then(setDevice).catch(() => setDevice(null));
    if (u?.managed) api<Limits>('/me/family-limits').then(setLimits).catch(() => setLimits(null));
    if (u?.kind === 'player') api<Family>('/family').then((f) => { setFam(f); setAdult(true); }).catch((e) => { if ((e as ApiError).status === 403) setAdult(false); });
  }, []);
  useEffect(() => { void load(); api<{ items: { slug: string; title: string }[] }>('/games?limit=100').then((r) => setGames(r.items)).catch(() => undefined); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); setMsg(ok ?? null); await load(); } catch (e) { setMsg((e as ApiError).message); } };
  const switchTo = async (id: string, p?: string) => {
    try { await api('/family/switch', { method: 'POST', body: { profileId: id, ...(p ? { pin: p } : {}) } }); refreshMe(); setPinFor(null); setPin(''); window.location.assign(p ? '/family' : '/'); }
    catch (e) { setMsg((e as ApiError).message); }
  };
  const patch = (id: string, body: object) => run(() => api(`/family/profiles/${id}`, { method: 'PATCH', body }), 'Saved.');

  return (
    <>
      <h1>Family</h1>
      {device && (
        <section className="card" aria-labelledby="who-h">
          <h2 id="who-h">Who&apos;s playing?</h2>
          <p className="small muted">{device.label}: a shared family device.</p>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {device.profiles.map((p) => (
              <button key={p.id} className={`btn ${p.current ? '' : 'ghost'}`} aria-pressed={p.current} onClick={() => (p.parent ? setPinFor(p.id) : void switchTo(p.id))}>
                <span aria-hidden="true">{ICON[p.avatar] ?? '🙂'}</span> {p.name}{p.parent ? ' (grown-up)' : ''}
              </button>
            ))}
          </div>
          {pinFor && (
            <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void switchTo(pinFor, pin); }}>
              <label htmlFor="pin-in">Parent PIN</label>
              <input id="pin-in" inputMode="numeric" autoComplete="off" type="password" value={pin} maxLength={8} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              <button className="btn small" type="submit">Switch</button>
            </form>
          )}
        </section>
      )}
      {me?.managed && limits && (
        <section className="card" aria-labelledby="mine-h">
          <h2 id="mine-h">Hi {me.displayName}!</h2>
          {limits.blocked ? <p className="notice">{limits.blocked}</p> : limits.minutesLeft != null ? <p>You have <b>{limits.minutesLeft} minutes</b> of game time left today.</p> : <p>Have fun!</p>}
          {!!limits.picks?.length && <><h3>Your family picks</h3><ul className="list">{limits.picks.map((g) => <li key={g.slug}><Link href={`/game/${g.slug}`}>{g.title}</Link></li>)}</ul></>}
        </section>
      )}
      {me && me.kind !== 'player' && !me.managed && !device && <p className="notice"><Link href="/login?next=/family">Sign in</Link> with a grown-up account (18 or over) to set up child profiles.</p>}
      {me?.kind === 'player' && !adult && <p className="notice">Family profiles are managed by a grown-up account (18 or over).</p>}
      {fam && (
        <>
          <p className="muted">Child profiles have no email or password and never show their name publicly. They can&apos;t add friends, post, join clubs, share pictures or quick-match with strangers; they can play with you in private family rooms. You set bedtime, daily time and which games they can play.</p>
          <section className="section" aria-labelledby="kids-h">
            <h2 id="kids-h">Child profiles ({fam.profiles.length} of {fam.limits.profiles})</h2>
            {fam.profiles.map((p) => (
              <details key={p.id} className="card" style={{ marginBottom: 8 }}>
                <summary><span aria-hidden="true">{ICON[p.avatar] ?? '🙂'}</span> <b>{p.name}</b> <span className="small muted">· {p.todayMinutes} min today{p.settings.dailyMinutes ? ` of ${p.settings.dailyMinutes}` : ''}</span></summary>
                <div className="grid-cards">
                  <div className="field"><label htmlFor={`dm-${p.id}`}>Daily game time (minutes, 0 = no limit)</label>
                    <input id={`dm-${p.id}`} type="number" min={0} max={600} step={5} defaultValue={p.settings.dailyMinutes} onBlur={(e) => void patch(p.id, { dailyMinutes: Number(e.target.value) })} /></div>
                  <div className="field"><label htmlFor={`bs-${p.id}`}>Bedtime starts</label>
                    <select id={`bs-${p.id}`} defaultValue={p.settings.bedtimeStart ?? ''} onChange={(e) => void patch(p.id, { bedtimeStart: e.target.value === '' ? null : Number(e.target.value), timezone: tz() })}><option value="">No bedtime</option>{hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></div>
                  <div className="field"><label htmlFor={`be-${p.id}`}>Bedtime ends</label>
                    <select id={`be-${p.id}`} defaultValue={p.settings.bedtimeEnd ?? ''} onChange={(e) => void patch(p.id, { bedtimeEnd: e.target.value === '' ? null : Number(e.target.value), timezone: tz() })}><option value="">No bedtime</option>{hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></div>
                  <label className="row small"><input type="checkbox" defaultChecked={p.settings.picksOnly} onChange={(e) => void patch(p.id, { picksOnly: e.target.checked })} /> Only family picks</label>
                </div>
                <p className="small muted">Time zone: {p.settings.timezone}</p>
                {p.week.length > 0 && <><h3>Last 7 days</h3><ul className="list small">{p.week.map((w) => <li key={w.slug}>{w.title}: {w.minutes} min</li>)}</ul></>}
                <button className="btn ghost small" onClick={() => { if (window.confirm(`Remove ${p.name}'s profile and progress? This can't be undone.`)) void run(() => api(`/family/profiles/${p.id}`, { method: 'DELETE' }), 'Profile removed.'); }}>Remove profile</button>
              </details>
            ))}
            {fam.profiles.length < fam.limits.profiles && (
              <form className="card" onSubmit={(e) => { e.preventDefault(); void run(() => api('/family/profiles', { method: 'POST', body: { name: form.name, avatar: form.avatar, birthYear: Number(form.birthYear), timezone: tz() } }), `Added ${form.name}.`).then(() => setForm({ ...form, name: '' })); }}>
                <h3>Add a child profile</h3>
                <div className="field"><label htmlFor="kid-name">First name or nickname</label><input id="kid-name" value={form.name} maxLength={20} required onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="field"><label htmlFor="kid-year">Year born</label><input id="kid-year" type="number" min={new Date().getFullYear() - 17} max={new Date().getFullYear()} value={form.birthYear} onChange={(e) => setForm({ ...form, birthYear: e.target.value })} /></div>
                <div className="field"><label htmlFor="kid-avatar">Picture</label><select id="kid-avatar" value={form.avatar} onChange={(e) => setForm({ ...form, avatar: e.target.value })}>{fam.avatars.map((a) => <option key={a} value={a}>{ICON[a]} {a}</option>)}</select></div>
                <p className="small muted">New profiles start with 60 minutes a day and a bedtime from 20:00 to 07:00. You can change these.</p>
                <button className="btn small" type="submit">Add profile</button>
              </form>
            )}
          </section>
          <section className="section" aria-labelledby="picks-h">
            <h2 id="picks-h">Family picks</h2>
            {fam.picks.length === 0 ? <p className="muted small">No picks yet.</p> : <ul className="list">{fam.picks.map((g) => <li key={g.slug}><Link href={`/game/${g.slug}`}>{g.title}</Link> <button className="btn ghost small" onClick={() => void run(() => api(`/family/picks/${g.slug}`, { method: 'PUT', body: { pick: false } }))}>Remove</button></li>)}</ul>}
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (pickSlug) void run(() => api(`/family/picks/${pickSlug}`, { method: 'PUT', body: { pick: true } })); }}>
              <label htmlFor="pick-game">Add a game</label>
              <select id="pick-game" value={pickSlug} onChange={(e) => setPickSlug(e.target.value)}><option value="">Choose…</option>{games.filter((g) => !fam.picks.some((p) => p.slug === g.slug)).map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}</select>
              <button className="btn small" type="submit">Add</button>
            </form>
          </section>
          <section className="section" aria-labelledby="dev-h">
            <h2 id="dev-h">Shared family device</h2>
            <p className="small">On a family device, everyone picks their profile from &quot;Who&apos;s playing?&quot;. Switching back to your account needs your parent PIN.</p>
            <form className="card" onSubmit={(e) => { e.preventDefault(); void run(() => api('/family/pin', { method: 'PUT', body: pinForm }), 'Parent PIN saved.').then(() => setPinForm({ pin: '', password: '' })); }}>
              <h3>{fam.pinSet ? 'Change parent PIN' : 'Set a parent PIN'}</h3>
              <div className="field"><label htmlFor="new-pin">PIN (4 to 8 digits)</label><input id="new-pin" type="password" inputMode="numeric" autoComplete="off" value={pinForm.pin} maxLength={8} onChange={(e) => setPinForm({ ...pinForm, pin: e.target.value.replace(/\D/g, '') })} /></div>
              <div className="field"><label htmlFor="pin-pw">Your password</label><input id="pin-pw" type="password" autoComplete="current-password" value={pinForm.password} onChange={(e) => setPinForm({ ...pinForm, password: e.target.value })} /></div>
              <button className="btn small" type="submit">Save PIN</button>
            </form>
            {fam.devices.length > 0 && <ul className="list">{fam.devices.map((d) => <li key={d.id}>{d.label}{d.thisDevice && ' (this browser)'} <button className="btn ghost small" onClick={() => void run(() => api(`/family/devices/${d.id}`, { method: 'DELETE' }), 'Device removed.')}>Remove</button></li>)}</ul>}
            {!fam.devices.some((d) => d.thisDevice) && <button className="btn small" disabled={!fam.pinSet} onClick={() => void run(() => api('/family/devices', { method: 'POST', body: { label: 'Family device' } }), 'This browser is now a family device.')}>Make this browser a family device</button>}
          </section>
          <section className="section" aria-labelledby="room-h">
            <h2 id="room-h">Private family rooms</h2>
            <p className="small">Open a two-player game (for example <Link href="/game/stack-four">Stack Four</Link>) and choose &quot;Family room&quot;. Only you and your child profiles can join it.</p>
          </section>
        </>
      )}
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
