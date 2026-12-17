'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Person { id: string; username: string; name: string; avatar?: string; at?: string }
interface Friend extends Person { since: string; presence: { online: boolean; lastSeen: string | null; playing: { slug: string; title: string } | null } | null }
interface Data { code: string; settings: { presence: 'friends' | 'nobody'; requests: 'everyone' | 'code-only' | 'nobody'; shareActivity: boolean; under16: boolean }; friends: Friend[]; incoming: Person[]; outgoing: Person[] }
interface Challenge { code: string; from: string; game: { slug: string; title: string }; target: number; myBest: number | null; status: string; at: string }

const STATUS: Record<string, string> = { open: 'Not played yet', tried: 'Not beaten yet', beaten: 'Beaten ✓', expired: 'Ended' };

/** Friends, requests, challenges, privacy and safety (SOC-001, SOC-004, SOC-005, SOC-021). No messaging by design. */
export function Friends() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [d, setD] = useState<Data | null>(null);
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [blocks, setBlocks] = useState<Person[]>([]);
  const [add, setAdd] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const [f, c, b] = await Promise.all([api<Data>('/me/friends'), api<{ items: Challenge[] }>('/me/challenges'), api<{ items: Person[] }>('/me/blocks')]);
    setD(f); setChallenges(c.items); setBlocks(b.items);
  }, []);
  useEffect(() => { getMe().then((u) => { setMe(u); if (u?.kind === 'player') void load(); }); }, [load]);

  async function run(fn: () => Promise<string | void>) {
    try { const t = await fn(); if (t) setMsg({ ok: true, text: t }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function request(e: React.FormEvent) {
    e.preventDefault();
    const v = add.trim();
    const body = v.includes('-') ? { code: v } : { username: v }; // usernames never contain a dash; codes always do
    await run(async () => {
      const r = await api<{ status: string; name: string }>('/friends/requests', { method: 'POST', body });
      setAdd('');
      return r.status === 'requested' ? `Request sent to ${r.name}.` : `You and ${r.name} are friends.`;
    });
  }

  if (me === undefined) return <div className="skeleton" style={{ height: 240 }} />;
  if (!me || me.kind !== 'player') return (
    <div className="stack"><h1>Friends</h1><div className="notice">Friends need an account so they can find you again. <Link href="/register">Create a free account</Link> or <Link href="/login">sign in</Link>. Your guest progress comes with you.</div></div>
  );
  if (!d) return <div className="skeleton" style={{ height: 240 }} />;
  return (
    <div className="stack">
      <h1>Friends</h1>
      <p className="muted">Play the same challenges and see when friends are playing. There is no chat or messaging on Joyloop, by design.</p>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <section className="card stack" aria-labelledby="add-h">
        <h2 id="add-h">Add a friend</h2>
        <p>Your friend code: <b data-testid="friend-code" style={{ fontSize: 20, letterSpacing: 2 }}>{d.code}</b>{' '}
          <button className="btn ghost small" onClick={() => void navigator.clipboard?.writeText(d.code)}>Copy</button>{' '}
          <button className="btn ghost small" onClick={() => void run(async () => { await api('/me/friends/code/reset', { method: 'POST' }); return 'You have a new friend code. The old one no longer works.'; })}>Get a new code</button></p>
        <p className="small muted">Share it only with people you know. {d.settings.under16 ? 'Because you are under 16, people can only add you with this code.' : ''}</p>
        <form className="row" onSubmit={request}>
          <label htmlFor="add-friend">{d.settings.under16 ? 'Friend code' : 'Friend code or username'}</label>
          <input id="add-friend" value={add} onChange={(e) => setAdd(e.target.value)} required minLength={3} maxLength={20} />
          <button className="btn small">Send request</button>
        </form>
      </section>

      {d.incoming.length > 0 && (
        <section className="card" aria-labelledby="in-h">
          <h2 id="in-h">Friend requests ({d.incoming.length})</h2>
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {d.incoming.map((p) => (
              <li key={p.id} className="row"><b>{p.name}</b> <span className="small muted">@{p.username}</span>
                <button className="btn small" onClick={() => void run(async () => { await api(`/friends/requests/${p.id}/accept`, { method: 'POST' }); return `You and ${p.name} are friends.`; })}>Accept {p.name}</button>
                <button className="btn ghost small" onClick={() => void run(async () => { await api(`/friends/requests/${p.id}/decline`, { method: 'POST' }); })}>Decline</button>
                <button className="btn ghost small" onClick={() => void run(async () => { await api('/blocks', { method: 'POST', body: { id: p.id } }); return `${p.name} is blocked.`; })}>Block</button>
              </li>))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="fr-h">
        <h2 id="fr-h">Your friends ({d.friends.length})</h2>
        {d.friends.length === 0 ? <p className="muted small">No friends yet. Share your code to get started.</p> : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {d.friends.map((f) => (
              <li key={f.id} className="row">
                <span aria-hidden>{f.presence?.online ? '🟢' : '⚪'}</span>
                <b>{f.name}</b> <span className="small muted">@{f.username}</span>
                <span className="small">{f.presence === null ? 'status hidden' : f.presence.online ? (f.presence.playing ? <>playing <Link href={`/game/${f.presence.playing.slug}`}>{f.presence.playing.title}</Link></> : 'online') : f.presence.lastSeen ? `last seen ${new Date(f.presence.lastSeen).toLocaleDateString()}` : 'not seen yet'}</span>
                <details className="small"><summary>More</summary>
                  <div className="row">
                    <button className="btn ghost small" onClick={() => void run(async () => { await api(`/friends/${f.id}`, { method: 'DELETE' }); return `Removed ${f.name}.`; })}>Remove friend</button>
                    <button className="btn ghost small" onClick={() => void run(async () => { await api('/blocks', { method: 'POST', body: { id: f.id } }); return `${f.name} is blocked.`; })}>Block</button>
                    <Link className="btn ghost small" href={`/friends?report=${encodeURIComponent(f.username)}#report`}>Report</Link>
                  </div>
                </details>
              </li>))}
          </ul>
        )}
        {d.outgoing.length > 0 && <p className="small muted">Waiting for: {d.outgoing.map((p) => <span key={p.id}>{p.name} <button className="btn ghost small" onClick={() => void run(async () => { await api(`/friends/requests/${p.id}/cancel`, { method: 'POST' }); })}>Cancel</button> </span>)}</p>}
      </section>

      <section className="card" aria-labelledby="ch-h">
        <h2 id="ch-h">Challenges from friends</h2>
        {challenges.length === 0 ? <p className="muted small">When a friend sends you a challenge, it appears here. Send one from the end of any run with “Challenge a friend”.</p> : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {challenges.map((c) => <li key={c.code}><Link href={`/challenge/${c.code}`}>{c.from}: beat {c.target} in {c.game.title}</Link> <span className="small muted">{STATUS[c.status]}{c.myBest !== null ? ` · your best ${c.myBest}` : ''}</span></li>)}
          </ul>
        )}
      </section>

      <ActivityFeed />
      <Privacy settings={d.settings} onSaved={() => void load()} />
      <ReportPlayer />
      {blocks.length > 0 && (
        <section className="card" aria-labelledby="bl-h">
          <h2 id="bl-h">Blocked players</h2>
          <ul style={{ listStyle: 'none', padding: 0 }}>{blocks.map((b) => <li key={b.id}>{b.name} <button className="btn ghost small" onClick={() => void run(async () => { await api(`/blocks/${b.id}`, { method: 'DELETE' }); return `${b.name} is unblocked.`; })}>Unblock {b.name}</button></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function Privacy({ settings, onSaved }: { settings: Data['settings']; onSaved: () => void }) {
  const [s, setS] = useState(settings);
  const [saved, setSaved] = useState(false);
  async function save(next: typeof s) { setS(next); setSaved(false); await api('/me/social', { method: 'PUT', body: { presence: next.presence, requests: next.requests, shareActivity: next.shareActivity } }); setSaved(true); onSaved(); }
  return (
    <section className="card stack" aria-labelledby="pv-h">
      <h2 id="pv-h">Friends privacy</h2>
      <label><input type="checkbox" checked={s.presence === 'friends'} onChange={(e) => void save({ ...s, presence: e.target.checked ? 'friends' : 'nobody' })} /> Let friends see when I&apos;m online and what I&apos;m playing (you then see theirs too)</label>
      <label><input type="checkbox" checked={s.shareActivity} onChange={(e) => void save({ ...s, shareActivity: e.target.checked })} /> Show my achievements, reviews and wins in my friends&apos; activity feed</label>
      <label htmlFor="pv-req">Who can send me friend requests</label>
      <select id="pv-req" value={s.requests} onChange={(e) => void save({ ...s, requests: e.target.value as typeof s.requests })}>
        {!settings.under16 && <option value="everyone">Anyone with my username or code</option>}
        <option value="code-only">Only people with my friend code</option>
        <option value="nobody">Nobody</option>
      </select>
      {saved && <p className="small" role="status">Saved.</p>}
    </section>
  );
}

function ReportPlayer() {
  const [username, setUsername] = useState('');
  const [reason, setReason] = useState('name');
  const [note, setNote] = useState('');
  const [block, setBlock] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { const u = new URLSearchParams(location.search).get('report'); if (u) setUsername(u); }, []);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    try { const r = await api<{ message: string }>('/players/report', { method: 'POST', body: { username, reason, note, block } }); setMsg({ ok: true, text: r.message }); setNote(''); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }
  return (
    <section className="card" id="report" aria-labelledby="rp-h">
      <h2 id="rp-h">Report a player</h2>
      <form className="stack" style={{ gap: 8 }} onSubmit={send}>
        <label htmlFor="rp-user">Their username</label>
        <input id="rp-user" value={username} onChange={(e) => setUsername(e.target.value)} required />
        <label htmlFor="rp-reason">What happened?</label>
        <select id="rp-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="name">Offensive name</option><option value="cheating">Cheating</option><option value="harassment">Harassment or bullying</option>
          <option value="impersonation">Pretending to be someone</option><option value="child-safety">I feel unsafe / child safety</option><option value="other">Something else</option>
        </select>
        <label htmlFor="rp-note">Details (optional)</label>
        <textarea id="rp-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        <label><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} /> Also block them</label>
        <div><button className="btn small">Send report</button></div>
        <p className="small muted">They are not told who reported them. A person reviews every report.</p>
        {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      </form>
    </section>
  );
}

interface FeedItem { kind: string; at: string; text: string; link: string }
/** Friends' activity (SOC-012): only friends who share it; never free text from strangers. */
function ActivityFeed() {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  useEffect(() => { api<{ items: FeedItem[] }>('/me/feed').then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  return (
    <section className="card" aria-labelledby="feed-h">
      <h2 id="feed-h">Friends&apos; activity</h2>
      {!items ? <div className="skeleton" style={{ height: 60 }} /> : items.length === 0 ? <p className="muted small">Nothing new from your friends in the last two weeks.</p> : (
        <ul className="list">{items.map((i, n) => <li key={n} className="small" style={{ padding: '4px 0' }}><Link href={i.link}>{i.text}</Link> <span className="muted">· {new Date(i.at).toLocaleDateString()}</span></li>)}</ul>
      )}
    </section>
  );
}
