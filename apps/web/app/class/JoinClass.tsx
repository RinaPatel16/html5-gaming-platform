'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ensureUser } from '@/lib/client-api';

interface Mine { id: string; name: string; nickname: string; games: { slug: string; title: string }[] }

/** Learners join a class by code under a nickname (UX-010). Works as a guest. */
export function JoinClass() {
  const [code, setCode] = useState('');
  const [nickname, setNickname] = useState('');
  const [mine, setMine] = useState<Mine[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => api<{ items: Mine[] }>('/classes').then((r) => setMine(r.items)).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  return (
    <div className="stack" data-testid="join-class">
      <form className="card stack" style={{ maxWidth: 440 }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await ensureUser(); return api('/classes/join', { method: 'POST', body: { code, nickname } }); }, 'You joined the class.'); }}>
        <h1>Join a class</h1>
        <p>Enter the code from your teacher. Pick a nickname, not your full name. Your teacher sees your nickname, how many times you played the class games and your best score.</p>
        <div className="field"><label htmlFor="class-code">Class code</label><input id="class-code" autoCapitalize="characters" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <div className="field"><label htmlFor="class-nick">Nickname</label><input id="class-nick" maxLength={20} value={nickname} onChange={(e) => setNickname(e.target.value)} /></div>
        {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        <button className="btn">Join class</button>
      </form>
      {mine.map((c) => (
        <section className="card stack" key={c.id}>
          <h2>{c.name}</h2>
          <p className="small">You are <b>{c.nickname}</b>.</p>
          <ul>{c.games.map((g) => <li key={g.slug}><Link href={`/games/${g.slug}`}>{g.title}</Link></li>)}</ul>
          <button className="btn ghost small" onClick={() => run(() => api(`/classes/${c.id}`, { method: 'DELETE' }), `You left ${c.name}.`)}>Leave {c.name}</button>
        </section>
      ))}
    </div>
  );
}
