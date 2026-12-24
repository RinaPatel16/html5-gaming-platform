'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getMe } from '@/lib/client-api';
import type { User } from '@/lib/types';

interface Me { available: boolean; terms: string; educator: { school: string; roleTitle: string; status: string; statusReason: string | null } | null }
interface ClassRow { id: string; name: string; joinCode: string; status: string; endsAt: string; members: number }
interface Report { id: string; name: string; joinCode: string; status: string; endsAt: string; games: { slug: string; title: string }[]; members: { id: string; nickname: string; joinedAt: string; plays: number; best: number | null }[] }

/** Educator programme (UX-010): apply, then run classrooms. Learners appear by nickname only. */
export function EducatorPortal() {
  const [user, setUser] = useState<User | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [open, setOpen] = useState<Report | null>(null);
  const [apply, setApply] = useState({ school: '', roleTitle: '', accept: false });
  const [form, setForm] = useState({ name: '', games: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const m = await api<Me>('/educators/me');
    setMe(m);
    if (m.educator?.status === 'verified') setClasses((await api<{ items: ClassRow[] }>('/classrooms')).items);
  }, []);
  useEffect(() => { void getMe().then((u) => { setUser(u); if (u?.kind === 'player') void load().catch(() => undefined); }); }, [load]);
  const run = async (f: () => Promise<unknown>, ok?: string) => { setMsg(null); try { await f(); if (ok) setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  const openClass = (id: string) => run(async () => setOpen(await api<Report>(`/classrooms/${id}`)));

  const intro = (
    <>
      <h1>Joyloop for educators</h1>
      <p>Pick a few games, share a six-letter code, and see who played and their best score. Learners join with a nickname: no account, email or real name needed. You only see plays of the games you picked, made after each learner joined.</p>
    </>
  );
  if (user?.kind !== 'player') return <div className="card stack">{intro}<p><Link href="/login?next=/educators">Sign in</Link> or <Link href="/register">create an adult account</Link> to apply.</p></div>;
  if (!me) return <div className="card">{intro}</div>;
  if (!me.available) return <div className="card stack">{intro}<p className="notice">The educator programme is not open yet.</p></div>;
  return (
    <div className="stack" data-testid="educator-portal">
      <section className="card stack">
        {intro}
        {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        {!me.educator && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(() => api('/educators/register', { method: 'POST', body: { school: apply.school, roleTitle: apply.roleTitle, acceptTerms: apply.accept ? me.terms : '' } }), 'Thanks. We will check your details and let you know.'); }}>
            <h2>Apply</h2>
            <div className="field"><label htmlFor="ed-school">School or organisation</label><input id="ed-school" value={apply.school} onChange={(e) => setApply({ ...apply, school: e.target.value })} /></div>
            <div className="field"><label htmlFor="ed-role">Your role</label><input id="ed-role" placeholder="Teacher" value={apply.roleTitle} onChange={(e) => setApply({ ...apply, roleTitle: e.target.value })} /></div>
            <label><input type="checkbox" checked={apply.accept} onChange={(e) => setApply({ ...apply, accept: e.target.checked })} style={{ minHeight: 0 }} /> I am an adult educator, and I will use classrooms only for teaching ({me.terms}).</label>
            <button className="btn">Apply as an educator</button>
          </form>
        )}
        {me.educator && me.educator.status !== 'verified' && <p className="notice warn" role="status">Your application for {me.educator.school} is {me.educator.status}.{me.educator.statusReason ? ` ${me.educator.statusReason}` : ''}</p>}
      </section>
      {me.educator?.status === 'verified' && (
        <>
          <section className="card stack">
            <h2>Your classes</h2>
            {classes.length ? <ul>{classes.map((c) => <li key={c.id}><b>{c.name}</b>: code <code>{c.joinCode}</code>, {c.members} learners, {c.status} <button className="btn ghost small" onClick={() => openClass(c.id)}>Open {c.name}</button></li>)}</ul> : <p className="muted">No classes yet.</p>}
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ id: string; joinCode: string }>('/classrooms', { method: 'POST', body: { name: form.name, games: form.games.split(/[\s,]+/).filter(Boolean) } }); setForm({ name: '', games: '' }); await openClass(r.id); }, 'Class created.'); }}>
              <h3>New class</h3>
              <div className="field"><label htmlFor="cl-name">Class name</label><input id="cl-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field"><label htmlFor="cl-games">Games (the last part of each game&apos;s address, separated by spaces)</label><input id="cl-games" placeholder="sprint-sums word-weave" value={form.games} onChange={(e) => setForm({ ...form, games: e.target.value })} /></div>
              <button className="btn small">Create class</button>
            </form>
          </section>
          {open && (
            <section className="card stack" data-testid="class-report">
              <h2>{open.name}</h2>
              <p>Join code: <b data-testid="join-code">{open.joinCode}</b>. Learners go to <Link href="/class">/class</Link> and enter it. The class closes on {new Date(open.endsAt).toLocaleDateString()}.</p>
              <p className="small">Games: {open.games.map((g) => g.title).join(', ')}</p>
              <table className="table"><thead><tr><th scope="col">Nickname</th><th scope="col">Plays</th><th scope="col">Best score</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{open.members.map((m) => <tr key={m.id}><td>{m.nickname}</td><td>{m.plays}</td><td>{m.best ?? '–'}</td><td><button className="btn ghost small" onClick={() => run(async () => { await api(`/classrooms/${open.id}/members/${m.id}`, { method: 'DELETE' }); setOpen(await api<Report>(`/classrooms/${open.id}`)); }, `${m.nickname} removed.`)}>Remove {m.nickname}</button></td></tr>)}</tbody></table>
              <div className="row">
                <button className="btn ghost small" onClick={() => openClass(open.id)}>Refresh</button>
                <button className="btn secondary small" onClick={() => run(async () => { await api(`/classrooms/${open.id}`, { method: 'PATCH', body: { status: open.status === 'active' ? 'archived' : 'active' } }); setOpen(await api<Report>(`/classrooms/${open.id}`)); }, 'Saved.')}>{open.status === 'active' ? 'Archive class' : 'Reopen class'}</button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
