'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';

interface Group { slug: string; kind: 'team' | 'club'; name: string; description: string; joinPolicy: string; members: number; game: { slug: string; title: string } | null }
interface Mine { slug: string; kind: string; name: string; role: string }

/** Teams and clubs (SOC-006, SOC-007, INN-014). */
export function GroupsHome() {
  const router = useRouter();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [mine, setMine] = useState<Mine[]>([]);
  const [player, setPlayer] = useState(false);
  const [q, setQ] = useState('');
  const [code, setCode] = useState('');
  const [form, setForm] = useState({ kind: 'club' as 'team' | 'club', name: '', slug: '', description: '', joinPolicy: 'code' as 'open' | 'code' });
  const [msg, setMsg] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const toSlug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const load = useCallback(() => api<{ groups: Group[]; mine: Mine[] }>(`/groups${q ? `?q=${encodeURIComponent(q)}` : ''}`).then((r) => { setGroups(r.groups); setMine(r.mine); }).catch(() => setGroups([])), [q]);
  useEffect(() => { getMe().then((u) => setPlayer(u?.kind === 'player')); load(); }, [load]);
  const go = async (fn: () => Promise<{ slug: string }>) => { try { router.push(`/groups/${(await fn()).slug}`); } catch (e) { setMsg((e as ApiError).message); } };
  return (
    <>
      <h1>Teams and clubs</h1>
      <p className="muted">Clubs are for anyone who likes the same games. Teams are small (up to 20), invite-only and compete on weekly team boards. You can be in one team and up to five clubs.</p>
      {!player && <p className="notice"><Link href="/register?next=/groups">Create a free account</Link> to join or start one.</p>}
      {mine.length > 0 && (
        <section className="section" aria-labelledby="mine-h">
          <h2 id="mine-h">Yours</h2>
          <ul className="list">{mine.map((m) => <li key={m.slug}><Link href={`/groups/${m.slug}`}>{m.name}</Link> <span className="badge">{m.kind === 'team' ? 'Team' : 'Club'}</span> <span className="small muted">{m.role}</span></li>)}</ul>
        </section>
      )}
      {player && (
        <section className="section grid-cards" aria-label="Join or create">
          <form className="card" onSubmit={(e) => { e.preventDefault(); void go(() => api('/groups/join', { method: 'POST', body: { code } })); }}>
            <h2>Join with a code</h2>
            <div className="field"><label htmlFor="join-code">Invite code</label><input id="join-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} minLength={8} autoComplete="off" required /></div>
            <button className="btn small" type="submit">Join</button>
          </form>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void go(() => api<{ slug: string }>('/groups', { method: 'POST', body: { ...form, joinPolicy: form.kind === 'team' ? 'code' : form.joinPolicy } }).then(() => ({ slug: form.slug }))); }}>
            <h2>Start one</h2>
            <div className="field"><label htmlFor="g-kind">Type</label><select id="g-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as 'team' | 'club' })}><option value="club">Club</option><option value="team">Team</option></select></div>
            <div className="field"><label htmlFor="g-name">Name</label><input id="g-name" value={form.name} minLength={3} maxLength={40} required onChange={(e) => setForm({ ...form, name: e.target.value, slug: slugTouched ? form.slug : toSlug(e.target.value) })} /></div>
            <div className="field"><label htmlFor="g-slug">Web address</label><input id="g-slug" value={form.slug} pattern="[a-z0-9-]{3,40}" title="3 to 40 lowercase letters, numbers or dashes" required onChange={(e) => { setSlugTouched(true); setForm({ ...form, slug: e.target.value.toLowerCase() }); }} /></div>
            <div className="field"><label htmlFor="g-desc">About (optional)</label><textarea id="g-desc" rows={2} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            {form.kind === 'club' && <div className="field"><label htmlFor="g-policy">Who can join</label><select id="g-policy" value={form.joinPolicy} onChange={(e) => setForm({ ...form, joinPolicy: e.target.value as 'open' | 'code' })}><option value="code">Only people with the invite code</option><option value="open">Anyone 16 or over</option></select></div>}
            <button className="btn small" type="submit">Create</button>
          </form>
        </section>
      )}
      <section className="section" aria-labelledby="clubs-h">
        <div className="section-head"><h2 id="clubs-h">Open clubs</h2>
          <form role="search" onSubmit={(e) => { e.preventDefault(); load(); }}><label className="sr-only" htmlFor="g-q">Search clubs</label><input id="g-q" type="search" placeholder="Search clubs" value={q} onChange={(e) => setQ(e.target.value)} /></form>
        </div>
        {groups?.length === 0 && <p className="muted small">No open clubs yet.</p>}
        <ul className="grid-cards">
          {groups?.map((g) => (
            <li key={g.slug} className="card">
              <Link href={`/groups/${g.slug}`}><b>{g.name}</b></Link>
              <div className="small muted">{g.members} members{g.game ? ` · ${g.game.title}` : ''}</div>
              {g.description && <p className="small">{g.description}</p>}
            </li>
          ))}
        </ul>
      </section>
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
