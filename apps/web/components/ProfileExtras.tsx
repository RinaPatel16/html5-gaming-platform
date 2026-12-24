'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

/** Links to the Phase 8 player pages. */
export function ProfileLinks() {
  return (
    <p className="row small" data-testid="profile-links">
      <Link href="/journey">🧗 Skill journey</Link><Link href="/yearbook">📖 Yearbook</Link><Link href="/replays">🎞️ Replays</Link><Link href="/concierge">🧭 Play Concierge</Link>
    </p>
  );
}

/** PLY-031: consent for help after a rough patch (the how-to again, and the easier board). */
export function AdaptiveHelpToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ enabled: boolean }>('/me/adaptive-help').then((r) => setOn(r.enabled)).catch(() => setOn(null)); }, []);
  if (on === null) return null;
  return (
    <label style={{ fontWeight: 400 }}>
      <input type="checkbox" checked={on} onChange={(e) => { const v = e.target.checked; setOn(v); api('/me/adaptive-help', { method: 'PUT', body: { enabled: v } }).catch(() => setOn(!v)); }} style={{ minHeight: 0 }} />{' '}
      Offer help when I&apos;m stuck: after three quick practice runs in a row, show the how-to and suggest an easier board. Uses only my recent runs.
    </label>
  );
}

interface Share { id: string; label: string; reads: number; lastReadAt: string | null; createdAt: string }
/** INN-008: codes you give a partner site so it can show your Joyloop profile (name, level, achievements, verified bests). */
export function ProfileShares() {
  const [items, setItems] = useState<Share[]>([]);
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState<{ code: string; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<{ items: Share[] }>('/me/profile-shares').then((r) => setItems(r.items)).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="stack" data-testid="profile-shares">
      <h3>Share your profile with a partner site</h3>
      <p className="small">A code lets one partner site show your name, level, achievement count and verified best scores. Never your email or age. Remove a code to stop it at once.</p>
      <form className="row" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { const r = await api<{ code: string; label: string }>('/me/profile-shares', { method: 'POST', body: { label } }); setFresh(r); setLabel(''); await load(); } catch (x) { setErr((x as Error).message); } }}>
        <div className="field"><label htmlFor="share-label">Which site is it for?</label><input id="share-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} /></div>
        <button className="btn small">Make a code</button>
      </form>
      {err && <p className="error-text" role="alert">{err}</p>}
      {fresh && <p className="notice" role="status">Code for {fresh.label}: <code data-testid="share-code">{fresh.code}</code>. Copy it now: it is shown once.</p>}
      {items.length > 0 && <ul className="small">{items.map((s) => <li key={s.id}>{s.label}: read {s.reads} times{s.lastReadAt ? `, last ${new Date(s.lastReadAt).toLocaleDateString()}` : ''} <button className="btn ghost small" onClick={async () => { await api(`/me/profile-shares/${s.id}`, { method: 'DELETE' }); await load(); }}>Remove code for {s.label}</button></li>)}</ul>}
    </div>
  );
}
