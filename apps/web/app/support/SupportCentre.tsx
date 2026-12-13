'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ensureUser } from '@/lib/client-api';
import { readPrefs } from '@/components/PrefsMenu';

type Category = 'bug' | 'game' | 'account' | 'privacy' | 'idea' | 'other';
const CATEGORIES: [Category, string][] = [['bug', 'Something is broken (bug)'], ['game', 'A question about a game'], ['account', 'My account or sign-in'], ['privacy', 'Privacy or my data'], ['idea', 'An idea or suggestion'], ['other', 'Something else']];
const STATUS: Record<string, string> = { open: 'Waiting for us', waiting: 'We replied', resolved: 'Resolved' };
interface Ticket { id: string; category: Category; subject: string; game: string | null; gameTitle: string | null; status: string; createdAt: string; updatedAt: string }
interface Msg { id: number; staff: boolean; author: string; body: string; createdAt: string }

/** Device details for bug reports are gathered automatically so players never have to look them up. */
function deviceInfo() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Other';
  return { browser: ua.slice(0, 300), os, viewport: `${window.innerWidth}x${window.innerHeight}`, lite: readPrefs().lite, online: navigator.onLine, page: document.referrer ? new URL(document.referrer).pathname.slice(0, 300) : undefined };
}

export function SupportCentre() {
  const params = useSearchParams();
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [games, setGames] = useState<{ slug: string; title: string }[]>([]);
  const [open, setOpen] = useState<string | null>(params.get('ticket'));
  const load = () => api<{ tickets: Ticket[] }>('/support/tickets').then((r) => setTickets(r.tickets)).catch(() => setTickets([]));
  useEffect(() => {
    void ensureUser().then(load);
    void api<{ items: { slug: string; title: string }[] }>('/games?limit=100').then((r) => setGames(r.items)).catch(() => {});
  }, []);
  return (
    <>
      <NewRequest games={games} initialGame={params.get('game') ?? ''} onSent={(id) => { void load(); setOpen(id); }} />
      <section className="card" aria-labelledby="mine-h">
        <h2 id="mine-h">Your requests</h2>
        {tickets === null && <div className="skeleton" style={{ height: 60 }} />}
        {tickets?.length === 0 && <p className="muted small">You have not contacted support yet.</p>}
        {tickets && tickets.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
            {tickets.map((t) => (
              <li key={t.id}>
                <button className="btn ghost small" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>{t.subject}</button>
                <span className="small muted"> {t.gameTitle ? `${t.gameTitle} · ` : ''}{STATUS[t.status]} · {new Date(t.updatedAt).toLocaleDateString()}</span>
                {open === t.id && <Thread id={t.id} onChange={load} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function NewRequest({ games, initialGame, onSent }: { games: { slug: string; title: string }[]; initialGame: string; onSent: (id: string) => void }) {
  const [category, setCategory] = useState<Category>('bug');
  const [game, setGame] = useState(initialGame);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [steps, setSteps] = useState('');
  const [expected, setExpected] = useState('');
  const [actual, setActual] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const bug = category === 'bug';
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      await ensureUser();
      const r = await api<{ id: string }>('/support/tickets', { method: 'POST', body: {
        category, subject, message, game: game || undefined,
        bug: bug ? { steps, expected, actual, device: deviceInfo() } : undefined,
      } });
      setSubject(''); setMessage(''); setSteps(''); setExpected(''); setActual('');
      setMsg('Thanks. Your request is in. We will reply here and send you a notification.');
      onSent(r.id);
    } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="card" aria-labelledby="new-h">
      <h2 id="new-h">Contact support</h2>
      <form className="stack" style={{ gap: 10 }} onSubmit={submit}>
        <label htmlFor="sp-cat">What is it about?</label>
        <select id="sp-cat" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label htmlFor="sp-game">Game (optional)</label>
        <select id="sp-game" value={game} onChange={(e) => setGame(e.target.value)}>
          <option value="">Not about a specific game</option>
          {games.map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}
        </select>
        <label htmlFor="sp-sub">Subject</label>
        <input id="sp-sub" required minLength={3} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} />
        {bug && (
          <fieldset className="stack" style={{ gap: 8 }}>
            <legend>Bug details</legend>
            <label htmlFor="sp-steps">What did you do? (steps)</label>
            <textarea id="sp-steps" required minLength={3} maxLength={2000} rows={3} value={steps} onChange={(e) => setSteps(e.target.value)} />
            <label htmlFor="sp-exp">What did you expect to happen? (optional)</label>
            <input id="sp-exp" maxLength={1000} value={expected} onChange={(e) => setExpected(e.target.value)} />
            <label htmlFor="sp-act">What happened instead?</label>
            <input id="sp-act" required minLength={3} maxLength={1000} value={actual} onChange={(e) => setActual(e.target.value)} />
            <p className="small muted">We add your browser, system and screen size automatically. Nothing else about your device is sent.</p>
          </fieldset>
        )}
        <label htmlFor="sp-msg">{bug ? 'Anything else?' : 'Your message'}</label>
        <textarea id="sp-msg" required minLength={3} maxLength={4000} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
        <div><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button></div>
        {msg && <p className="small" role="status">{msg}</p>}
      </form>
    </section>
  );
}

function Thread({ id, onChange }: { id: string; onChange: () => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [reply, setReply] = useState('');
  const load = () => api<{ messages: Msg[] }>(`/support/tickets/${id}`).then((r) => setMsgs(r.messages)).catch(() => setMsgs([]));
  useEffect(() => { void load(); }, [id]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    await api(`/support/tickets/${id}/messages`, { method: 'POST', body: { body: reply } });
    setReply(''); await load(); onChange();
  }
  return (
    <div className="card stack" style={{ gap: 8, marginTop: 6 }}>
      {msgs === null ? <div className="skeleton" style={{ height: 40 }} /> : (
        <ol className="stack" aria-label="Conversation" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
          {msgs.map((m) => <li key={m.id}><b>{m.staff ? 'Joyloop support' : 'You'}</b> <span className="small muted">{new Date(m.createdAt).toLocaleString()}</span><div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div></li>)}
        </ol>
      )}
      <form className="stack" style={{ gap: 6 }} onSubmit={send}>
        <label htmlFor={`rp-${id}`} className="small">Add a reply</label>
        <textarea id={`rp-${id}`} rows={2} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} />
        <div><button className="btn small" disabled={!reply.trim()}>Send reply</button></div>
      </form>
    </div>
  );
}
