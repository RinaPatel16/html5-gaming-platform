'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';
import { PushToggle } from './PushToggle';

interface Note { id: string; kind: string; title: string; body: string; link: string | null; created_at: string; read_at: string | null }
interface Prefs { challengeBeaten: boolean; quests: boolean; achievements: boolean; referrals: boolean; emailDigest: boolean; push?: boolean; quietStart: number; quietEnd: number }

const TOGGLES: [keyof Prefs, string][] = [
  ['challengeBeaten', 'When someone beats a challenge I shared'],
  ['quests', 'When a quest is ready to claim'],
  ['achievements', 'When I unlock an achievement'],
  ['referrals', 'When an invited friend earns me XP'],
];

/** Notification centre (DIS-004) and preferences (OPS-006). */
export function Inbox() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [items, setItems] = useState<Note[] | null>(null);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const u = await getMe();
    setMe(u);
    if (!u) { setItems([]); return; }
    const [n, p] = await Promise.all([api<{ items: Note[] }>('/me/notifications'), api<Prefs>('/me/notification-prefs')]);
    setItems(n.items); setPrefs(p);
  }, []);
  useEffect(() => { load().catch(() => setItems([])); }, [load]);

  async function markAll() {
    await api('/me/notifications/read', { method: 'POST', body: {} });
    window.dispatchEvent(new Event('h5:notifications'));
    load();
  }
  async function save(patch: Partial<Prefs>) {
    const before = prefs;
    if (prefs) setPrefs({ ...prefs, ...patch }); // optimistic, so the control responds immediately
    try {
      setPrefs(await api<Prefs>('/me/notification-prefs', { method: 'PUT', body: patch }));
      setMsg('Preferences saved.');
    } catch (e) { setPrefs(before); setMsg((e as ApiError).message); }
  }

  if (me === undefined || items === null) return <div className="skeleton" style={{ height: 200 }} />;
  const unread = items.filter((n) => !n.read_at).length;
  return (
    <>
      <h1>Notifications</h1>
      {msg && <div className="notice" role="status">{msg}</div>}
      {!me && <div className="notice">Nothing here yet. Play a game and we&apos;ll keep you posted on achievements and challenges.</div>}
      {me && (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <span className="muted">{unread} unread</span>
            {unread > 0 && <button className="btn small secondary" onClick={markAll}>Mark all as read</button>}
          </div>
          {items.length === 0 ? <p className="muted">You&apos;re all caught up.</p> : (
            <ul className="list" data-testid="inbox" style={{ listStyle: 'none', padding: 0 }}>
              {items.map((n) => (
                <li key={n.id} className="card" style={{ marginBottom: 8, borderLeft: n.read_at ? undefined : '4px solid var(--accent)' }}>
                  <b>{n.title}</b>{!n.read_at && <span className="sr-only"> (unread)</span>}
                  {n.body && <p className="small" style={{ margin: '4px 0' }}>{n.body}</p>}
                  <span className="small muted">{new Date(n.created_at).toLocaleString()}</span>
                  {n.link && <> · <Link className="small" href={n.link}>Open</Link></>}
                </li>
              ))}
            </ul>
          )}
          {prefs && (
            <section className="card" style={{ marginTop: 20 }}>
              <h2>Preferences</h2>
              <fieldset style={{ border: 0, padding: 0 }}>
                <legend className="small muted">Show a notice in this inbox:</legend>
                {TOGGLES.map(([k, label]) => (
                  <label key={k} style={{ display: 'block' }}><input type="checkbox" checked={prefs[k] as boolean} onChange={(e) => save({ [k]: e.target.checked })} /> {label}</label>
                ))}
              </fieldset>
              <h3>Email</h3>
              {me.kind === 'player' ? (
                <>
                  <label style={{ display: 'block' }}><input type="checkbox" checked={prefs.emailDigest} onChange={(e) => save({ emailDigest: e.target.checked })} /> Send me a weekly email summary of unread notices (off unless you turn it on)</label>
                  <div className="row small">
                    <label>Quiet hours from <select value={prefs.quietStart} onChange={(e) => save({ quietStart: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>
                    <label>to <select value={prefs.quietEnd} onChange={(e) => save({ quietEnd: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>
                    <span className="muted">(UTC). We never send email or push notifications during quiet hours.</span>
                  </div>
                </>
              ) : <p className="small muted"><Link href="/register">Create an account</Link> to get optional email summaries.</p>}
              <h3>Push</h3>
              {me.kind === 'player' ? <PushToggle /> : <p className="small muted"><Link href="/register">Create an account</Link> to get push notifications.</p>}
            </section>
          )}
        </>
      )}
    </>
  );
}
