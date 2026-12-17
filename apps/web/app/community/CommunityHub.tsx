'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, getMe } from '@/lib/client-api';
import { ReportContent } from '@/components/ReportContent';

interface Poll { id: string; question: string; options: string[]; closesAt: string; open: boolean; myVote: number | null; total: number | null; results: number[] | null }
interface Idea { id: string; title: string; body: string; status: string; staffNote: string | null; votes: number; voted: boolean; author: string; mine: boolean }
const STATUS: Record<string, string> = { pending: 'Waiting for the team', open: 'Open for votes', planned: 'Planned', done: 'Done', declined: 'Not planned' };

/** Polls and community feature voting (SOC-014). */
export function CommunityHub() {
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [sort, setSort] = useState<'top' | 'new'>('top');
  const [player, setPlayer] = useState(false);
  const [form, setForm] = useState({ title: '', body: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ polls: Poll[] }>('/polls').then((r) => setPolls(r.polls)).catch(() => setPolls([]));
    api<{ ideas: Idea[] }>(`/ideas?sort=${sort}`).then((r) => setIdeas(r.ideas)).catch(() => setIdeas([]));
  }, [sort]);
  useEffect(() => { getMe().then((u) => setPlayer(u?.kind === 'player')); load(); }, [load]);
  const run = async (fn: () => Promise<{ note?: string } | unknown>) => { try { const r = await fn() as { note?: string } | undefined; setMsg(r?.note ?? null); load(); } catch (e) { setMsg((e as ApiError).message); } };
  return (
    <>
      <h1>Polls and ideas</h1>
      <p className="muted">Help decide what comes next. One vote per account. {!player && <><Link href="/register?next=/community">Create a free account</Link> to vote.</>}</p>
      <section className="section" aria-labelledby="polls-h">
        <h2 id="polls-h">Polls</h2>
        {polls?.length === 0 && <p className="muted small">No polls right now.</p>}
        {polls?.map((p) => (
          <fieldset key={p.id} className="card" style={{ marginBottom: 8 }}>
            <legend><b>{p.question}</b></legend>
            <p className="small muted">{p.open ? `Closes ${new Date(p.closesAt).toLocaleString()}` : 'Closed'}{p.total !== null && ` · ${p.total} votes`}</p>
            {p.options.map((o, i) => (
              <div key={i} className="row" style={{ justifyContent: 'space-between' }}>
                {p.open && p.myVote === null && player
                  ? <button className="btn ghost small" onClick={() => void run(() => api(`/polls/${p.id}/vote`, { method: 'POST', body: { option: i } }))}>{o}</button>
                  : <span>{o}{p.myVote === i && ' (your vote)'}</span>}
                {p.results && <span className="small">{p.total ? Math.round((p.results[i]! / p.total) * 100) : 0}%</span>}
              </div>
            ))}
            {!p.results && <p className="small muted">Results show after you vote.</p>}
          </fieldset>
        ))}
      </section>
      <section className="section" aria-labelledby="ideas-h">
        <div className="section-head"><h2 id="ideas-h">Feature ideas</h2>
          <div className="tabs" role="tablist">{(['top', 'new'] as const).map((k) => <button key={k} role="tab" aria-selected={sort === k} onClick={() => setSort(k)}>{k === 'top' ? 'Most votes' : 'Newest'}</button>)}</div>
        </div>
        {player && (
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(() => api('/ideas', { method: 'POST', body: form })).then(() => setForm({ title: '', body: '' })); }}>
            <div className="field"><label htmlFor="idea-title">Your idea</label><input id="idea-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} minLength={6} maxLength={120} required /></div>
            <div className="field"><label htmlFor="idea-body">Why it would help (optional)</label><textarea id="idea-body" rows={2} value={form.body} maxLength={2000} onChange={(e) => setForm({ ...form, body: e.target.value })} /></div>
            <button className="btn small" type="submit">Suggest</button>
          </form>
        )}
        <ul className="list">
          {ideas?.map((i) => (
            <li key={i.id} className="card" style={{ marginBottom: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div><b>{i.title}</b> <span className="badge">{STATUS[i.status] ?? i.status}</span><div className="small muted">by {i.author}</div></div>
                <div className="row">
                  <span className="small">{i.votes} votes</span>
                  {player && i.status === 'open' && !i.mine && <button className="btn ghost small" aria-pressed={i.voted} onClick={() => void run(() => api(`/ideas/${i.id}/vote`, { method: 'POST', body: { vote: !i.voted } }))}>{i.voted ? '✓ Voted' : 'Vote'}</button>}
                </div>
              </div>
              {i.body && <p className="small">{i.body}</p>}
              {i.staffNote && <p className="small"><b>Team:</b> {i.staffNote}</p>}
              {player && !i.mine && i.status !== 'pending' && <ReportContent kind="idea" id={i.id} />}
            </li>
          ))}
        </ul>
      </section>
      {msg && <p role="status" className="notice">{msg}</p>}
    </>
  );
}
