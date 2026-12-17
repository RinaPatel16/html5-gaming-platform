'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import { ReportContent } from '@/components/ReportContent';

interface Member { id: string; name: string; role: 'owner' | 'officer' | 'member'; isMe: boolean }
interface Group { id: string; slug: string; kind: 'team' | 'club'; name: string; description: string; joinPolicy: string; game: { slug: string; title: string } | null; myRole: string | null; inviteCode?: string; members: Member[] | null; memberCount: number; limits: { members: number } }
interface Board { entries: { rank: number; name: string; score: number; isMe: boolean }[]; teamScore: number; rules: string }
interface Thread { id: string; title: string; replies: number; author: string; lastPostAt: string; status: string }
interface GameOpt { slug: string; title: string }

/** One team or club: members and roles, invite code, team board and members-only discussions. */
export function GroupView({ slug }: { slug: string }) {
  const router = useRouter();
  const [g, setG] = useState<Group | null>(null);
  const [missing, setMissing] = useState(false);
  const [player, setPlayer] = useState(false);
  const [games, setGames] = useState<GameOpt[]>([]);
  const [game, setGame] = useState('');
  const [board, setBoard] = useState<Board | null>(null);
  const [ranks, setRanks] = useState<{ rank: number; slug: string; name: string; score: number }[]>([]);
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [form, setForm] = useState({ title: '', body: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<Group>(`/groups/${slug}`).then((x) => {
    setG(x);
    if (!game) setGame(x.game?.slug ?? 'glowworm');
    if (x.myRole || x.joinPolicy === 'open') api<{ threads: Thread[] }>(`/groups/${slug}/threads`).then((r) => setThreads(r.threads)).catch(() => setThreads(null));
  }).catch((e) => { if ((e as ApiError).status === 404) setMissing(true); }), [slug, game]);
  useEffect(() => {
    getMe().then((u) => setPlayer(u?.kind === 'player'));
    api<{ items: GameOpt[] }>('/games?limit=100').then((r) => setGames(r.items)).catch(() => undefined);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!g || g.kind !== 'team' || !game || !(g.myRole || g.joinPolicy === 'open')) return;
    api<Board>(`/groups/${slug}/board?game=${game}`).then(setBoard).catch(() => setBoard(null));
    api<{ entries: { rank: number; slug: string; name: string; score: number }[] }>(`/teams/rankings?game=${game}`).then((r) => setRanks(r.entries.slice(0, 10))).catch(() => setRanks([]));
  }, [g, game, slug]);
  if (missing) return <><h1>Group not found</h1><Link href="/groups">Teams and clubs</Link></>;
  if (!g) return <div className="skeleton" style={{ height: 200 }} />;
  const run = async (fn: () => Promise<unknown>, after?: () => void) => { try { await fn(); setMsg(null); after ? after() : void load(); } catch (e) { setMsg((e as ApiError).message); } };
  const boss = g.myRole === 'owner' || g.myRole === 'officer';
  return (
    <>
      <p className="small"><Link href="/groups">← Teams and clubs</Link></p>
      <h1>{g.name} <span className="badge">{g.kind === 'team' ? 'Team' : 'Club'}</span></h1>
      <p className="muted">{g.memberCount} of {g.limits.members} members{g.game ? <> · <Link href={`/game/${g.game.slug}`}>{g.game.title}</Link></> : ''} · {g.joinPolicy === 'open' ? 'Anyone 16+ can join' : 'Invite code only'}</p>
      {g.description && <p>{g.description}</p>}
      {!g.myRole && player && g.joinPolicy === 'open' && <button className="btn" onClick={() => void run(() => api('/groups/join', { method: 'POST', body: { slug } }))}>Join this club</button>}
      {!g.myRole && g.joinPolicy !== 'open' && <p className="notice">This {g.kind} is private. Ask a member for the invite code, then <Link href="/groups">join with the code</Link>.</p>}
      {boss && g.inviteCode && (
        <section className="card" aria-labelledby="code-h">
          <h2 id="code-h">Invite code</h2>
          <p>Share this code only with people you know: <b data-testid="invite-code" style={{ fontFamily: 'monospace', fontSize: '1.3rem' }}>{g.inviteCode}</b></p>
          <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/code`, { method: 'POST' }))}>Make a new code (the old one stops working)</button>
        </section>
      )}
      {g.kind === 'team' && board && (
        <section className="section" aria-labelledby="board-h">
          <div className="section-head"><h2 id="board-h">Team board this week</h2>
            <label className="small">Game <select value={game} onChange={(e) => setGame(e.target.value)}>{games.map((x) => <option key={x.slug} value={x.slug}>{x.title}</option>)}</select></label>
          </div>
          <p className="small muted">{board.rules}</p>
          <p><b>Team score: {board.teamScore}</b></p>
          {board.entries.length === 0 ? <p className="muted small">No ranked runs this week yet.</p> : (
            <ol className="list">{board.entries.map((e) => <li key={e.rank} className={e.isMe ? 'me' : ''}>{e.rank}. {e.name} · {e.score}</li>)}</ol>
          )}
          {ranks.length > 0 && (<>
            <h3>Top teams this week</h3>
            <ol className="list" data-testid="team-rankings">{ranks.map((r) => <li key={r.slug}>{r.rank}. {r.slug === slug ? <b>{r.name}</b> : r.name} · {r.score}</li>)}</ol>
          </>)}
        </section>
      )}
      {g.members && (
        <section className="section" aria-labelledby="members-h">
          <h2 id="members-h">Members</h2>
          <ul className="list">
            {g.members.map((m) => (
              <li key={m.id} className="row" style={{ justifyContent: 'space-between' }}>
                <span>{m.name}{m.isMe && ' (you)'} <span className="badge">{m.role}</span></span>
                {!m.isMe && g.myRole === 'owner' && (
                  <span className="row">
                    {m.role === 'member' && <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/members/${m.id}`, { method: 'POST', body: { action: 'promote' } }))}>Make officer</button>}
                    {m.role === 'officer' && <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/members/${m.id}`, { method: 'POST', body: { action: 'demote' } }))}>Make member</button>}
                    <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/members/${m.id}`, { method: 'POST', body: { action: 'transfer' } }))}>Hand over</button>
                  </span>
                )}
                {!m.isMe && boss && (g.myRole === 'owner' ? m.role !== 'owner' : m.role === 'member') && <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/members/${m.id}`, { method: 'POST', body: { action: 'remove' } }))}>Remove</button>}
              </li>
            ))}
          </ul>
          {g.myRole && <button className="btn ghost small" onClick={() => void run(() => api(`/groups/${slug}/leave`, { method: 'POST' }), () => router.push('/groups'))}>Leave {g.kind}</button>}
        </section>
      )}
      {threads && (
        <section className="section" aria-labelledby="talk-h">
          <h2 id="talk-h">Members-only discussions</h2>
          {threads.length === 0 && <p className="muted small">No discussions yet.</p>}
          <ul className="list">{threads.map((t) => <li key={t.id}><Link href={`/forums/thread/${t.id}`}>{t.title}</Link> <span className="small muted">by {t.author} · {t.replies} replies{t.status === 'pending' ? ' · waiting for a moderator' : ''}</span></li>)}</ul>
          {g.myRole && (
            <form className="card" onSubmit={(e) => { e.preventDefault(); void run(() => api<{ note?: string }>(`/groups/${slug}/threads`, { method: 'POST', body: form }).then((r) => { setForm({ title: '', body: '' }); if (r.note) setMsg(r.note); })); }}>
              <div className="field"><label htmlFor="gt-title">Title</label><input id="gt-title" value={form.title} minLength={4} maxLength={120} required onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
              <div className="field"><label htmlFor="gt-body">Message</label><textarea id="gt-body" rows={3} value={form.body} minLength={2} maxLength={5000} required onChange={(e) => setForm({ ...form, body: e.target.value })} /></div>
              <button className="btn small" type="submit">Start discussion</button>
            </form>
          )}
        </section>
      )}
      {player && !g.myRole && <ReportContent kind="group" id={g.id} />}
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
