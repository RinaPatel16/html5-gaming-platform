'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Ev { slug: string; title: string; kind: string; status: string; published: boolean; startsAt: string; endsAt: string; game: { slug: string } | null; hostState: { phase?: string; message?: string } }
interface Tr { slug: string; title: string; game: string; status: string; startsAt: string; capacity: number; entrants: number }
interface Dispute { id: string; tournament: string; round: number; slot: number; aScore: number | null; bScore: number | null; by: string; reason: string }
interface Bc { id: string; title: string; audience: string; recipients: number; created_at: string }
interface Ach { id: string; name: string; description: string; xp: number; game: string | null; edited_at: string | null }

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const iso = (v: string) => new Date(v).toISOString();

/** Live-ops admin (ADM-010): events calendar with host controls, tournaments and disputes, broadcasts, achievement editing. Every write needs a reason and is audited. */
export function AdminLiveOps({ isAdmin }: { isAdmin: boolean }) {
  const [events, setEvents] = useState<Ev[]>([]);
  const [trs, setTrs] = useState<Tr[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [bcs, setBcs] = useState<Bc[]>([]);
  const [achs, setAchs] = useState<Ach[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const now = new Date();
  const [ev, setEv] = useState({ slug: '', title: '', kind: 'community-goal', game: '', startsAt: local(now), endsAt: local(new Date(now.getTime() + 7 * 86400_000)), metric: 'finishes', target: '1000', rewardItem: 'badge-community', published: true, description: '' });
  const [tr, setTr] = useState({ slug: '', title: '', game: 'glowworm', capacity: '8', registrationOpens: local(now), startsAt: local(new Date(now.getTime() + 2 * 86400_000)), roundHours: '24', rewardItem: 'title-champion' });
  const [bc, setBc] = useState({ title: '', body: '', link: '', audience: 'everyone' });
  const [hostMsg, setHostMsg] = useState('');

  const load = useCallback(async () => {
    const [e, t, b, a] = await Promise.all([api<{ items: Ev[] }>('/admin/events'), api<{ items: Tr[]; disputes: Dispute[] }>('/admin/tournaments'), api<{ items: Bc[] }>('/admin/broadcasts'), api<{ items: Ach[] }>('/admin/achievements')]);
    setEvents(e.items); setTrs(t.items); setDisputes(t.disputes); setBcs(b.items); setAchs(a.items);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    if (reason.trim().length < 2) { setMsg({ ok: false, text: 'Write a reason first. It goes in the audit log.' }); return; }
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  const createEvent = () => run(() => api('/admin/events', { method: 'POST', body: {
    slug: ev.slug, title: ev.title, description: ev.description, kind: ev.kind, game: ev.game || null, startsAt: iso(ev.startsAt), endsAt: iso(ev.endsAt), published: ev.published,
    config: ev.kind === 'community-goal' ? { metric: ev.metric, target: Number(ev.target) } : {}, rewardItem: ev.kind === 'hosted' ? null : ev.rewardItem || null, reason } }), 'Event created.');
  const host = (slug: string, action: string) => run(() => api(`/admin/events/${slug}/host`, { method: 'POST', body: { action, ...(hostMsg ? { message: hostMsg } : {}), reason } }), `Host action: ${action}.`);
  const createTr = () => run(() => api('/admin/tournaments', { method: 'POST', body: { slug: tr.slug, title: tr.title, game: tr.game, capacity: Number(tr.capacity), registrationOpens: iso(tr.registrationOpens), startsAt: iso(tr.startsAt), roundHours: Number(tr.roundHours), rewardItem: tr.rewardItem || null, reason } }), 'Tournament created.');
  const send = () => run(() => api('/admin/broadcasts', { method: 'POST', body: { title: bc.title, body: bc.body, link: bc.link || null, audience: bc.audience, reason } }), 'Broadcast sent.');

  return (
    <section className="card" aria-labelledby="lo-h">
      <h2 id="lo-h">Live ops</h2>
      <div className="field"><label htmlFor="lo-reason">Reason (required for every change, kept in the audit log)</label><input id="lo-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Events calendar</h3>
      <table className="table"><thead><tr><th>Event</th><th>Kind</th><th>When</th><th>State</th><th /></tr></thead>
        <tbody>{events.map((e) => (
          <tr key={e.slug}><td><a href={`/events/${e.slug}`}>{e.title}</a></td><td>{e.kind}</td><td className="small">{new Date(e.startsAt).toLocaleString()} to {new Date(e.endsAt).toLocaleString()}</td>
            <td>{e.published ? e.status : 'draft'}{e.kind === 'hosted' && ` · ${e.hostState.phase ?? 'scheduled'}`}</td>
            <td className="row">{isAdmin && <button className="btn ghost small" onClick={() => void run(() => api(`/admin/events/${e.slug}`, { method: 'DELETE', body: { reason } }), 'Event removed.')}>Remove</button>}
              {e.kind === 'hosted' && ['start', 'pause', 'resume', 'end', 'message'].map((a) => <button key={a} className="btn ghost small" onClick={() => void host(e.slug, a)}>{a}</button>)}</td></tr>))}</tbody></table>
      <div className="field"><label htmlFor="lo-hostmsg">Host message (for hosted events)</label><input id="lo-hostmsg" value={hostMsg} maxLength={280} onChange={(e) => setHostMsg(e.target.value)} /></div>
      {isAdmin && (
        <details><summary className="small"><b>New event</b></summary>
          <div className="grid-cards">
            <div className="field"><label htmlFor="ev-slug">Address (slug)</label><input id="ev-slug" value={ev.slug} onChange={(e) => setEv({ ...ev, slug: e.target.value })} /></div>
            <div className="field"><label htmlFor="ev-title">Title</label><input id="ev-title" value={ev.title} onChange={(e) => setEv({ ...ev, title: e.target.value })} /></div>
            <div className="field"><label htmlFor="ev-kind">Kind</label><select id="ev-kind" value={ev.kind} onChange={(e) => setEv({ ...ev, kind: e.target.value, rewardItem: e.target.value === 'festival' ? 'badge-festival' : 'badge-community' })}><option value="community-goal">Community goal</option><option value="festival">Festival</option><option value="hosted">Hosted event</option></select></div>
            <div className="field"><label htmlFor="ev-game">Game (slug; required for festivals)</label><input id="ev-game" value={ev.game} onChange={(e) => setEv({ ...ev, game: e.target.value })} /></div>
            <div className="field"><label htmlFor="ev-start">Starts</label><input id="ev-start" type="datetime-local" value={ev.startsAt} onChange={(e) => setEv({ ...ev, startsAt: e.target.value })} /></div>
            <div className="field"><label htmlFor="ev-end">Ends</label><input id="ev-end" type="datetime-local" value={ev.endsAt} onChange={(e) => setEv({ ...ev, endsAt: e.target.value })} /></div>
            {ev.kind === 'community-goal' && <>
              <div className="field"><label htmlFor="ev-metric">Goal counts</label><select id="ev-metric" value={ev.metric} onChange={(e) => setEv({ ...ev, metric: e.target.value })}><option value="finishes">Finished runs</option><option value="score">Total score</option></select></div>
              <div className="field"><label htmlFor="ev-target">Target</label><input id="ev-target" type="number" min={1} value={ev.target} onChange={(e) => setEv({ ...ev, target: e.target.value })} /></div>
            </>}
            <div className="field"><label htmlFor="ev-desc">Description</label><input id="ev-desc" value={ev.description} onChange={(e) => setEv({ ...ev, description: e.target.value })} /></div>
            <label className="small"><input type="checkbox" checked={ev.published} onChange={(e) => setEv({ ...ev, published: e.target.checked })} /> Published</label>
          </div>
          <button className="btn small" onClick={() => void createEvent()}>Create event</button>
        </details>
      )}

      <h3>Tournaments</h3>
      <table className="table"><thead><tr><th>Tournament</th><th>Game</th><th>Status</th><th>Players</th><th /></tr></thead>
        <tbody>{trs.map((t) => (
          <tr key={t.slug}><td><a href={`/tournaments/${t.slug}`}>{t.title}</a></td><td>{t.game}</td><td>{t.status}</td><td>{t.entrants}/{t.capacity}</td>
            <td>{isAdmin && (t.status === 'scheduled' || t.status === 'running') && <button className="btn ghost small" onClick={() => void run(() => api(`/admin/tournaments/${t.slug}/cancel`, { method: 'POST', body: { reason } }), 'Tournament cancelled.')}>Cancel</button>}</td></tr>))}</tbody></table>
      {disputes.length > 0 && <>
        <h4>Open disputes ({disputes.length})</h4>
        <ul className="list">{disputes.map((d) => (
          <li key={d.id} className="card" style={{ marginBottom: 6 }}>
            <b>{d.tournament}</b>, round {d.round} match {d.slot + 1} ({d.aScore ?? '–'} v {d.bScore ?? '–'}), from {d.by}: <span className="small">{d.reason}</span>
            {isAdmin && <div className="row">
              <button className="btn small" onClick={() => void run(() => api(`/admin/tournament-disputes/${d.id}/resolve`, { method: 'POST', body: { outcome: 'upheld', swapWinner: true, resolution: reason, reason } }), 'Upheld: winner changed.')}>Uphold and swap winner</button>
              <button className="btn ghost small" onClick={() => void run(() => api(`/admin/tournament-disputes/${d.id}/resolve`, { method: 'POST', body: { outcome: 'upheld', swapWinner: false, resolution: reason, reason } }), 'Upheld.')}>Uphold, keep result</button>
              <button className="btn ghost small" onClick={() => void run(() => api(`/admin/tournament-disputes/${d.id}/resolve`, { method: 'POST', body: { outcome: 'rejected', resolution: reason, reason } }), 'Rejected.')}>Reject</button></div>}
          </li>))}</ul>
      </>}
      {isAdmin && (
        <details><summary className="small"><b>New tournament</b></summary>
          <div className="grid-cards">
            <div className="field"><label htmlFor="tr-slug">Address (slug)</label><input id="tr-slug" value={tr.slug} onChange={(e) => setTr({ ...tr, slug: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-title">Title</label><input id="tr-title" value={tr.title} onChange={(e) => setTr({ ...tr, title: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-game">Game (slug)</label><input id="tr-game" value={tr.game} onChange={(e) => setTr({ ...tr, game: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-cap">Players</label><select id="tr-cap" value={tr.capacity} onChange={(e) => setTr({ ...tr, capacity: e.target.value })}>{[4, 8, 16, 32, 64].map((n) => <option key={n}>{n}</option>)}</select></div>
            <div className="field"><label htmlFor="tr-reg">Registration opens</label><input id="tr-reg" type="datetime-local" value={tr.registrationOpens} onChange={(e) => setTr({ ...tr, registrationOpens: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-start">Starts</label><input id="tr-start" type="datetime-local" value={tr.startsAt} onChange={(e) => setTr({ ...tr, startsAt: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-hours">Hours per round</label><input id="tr-hours" type="number" min={1} max={168} value={tr.roundHours} onChange={(e) => setTr({ ...tr, roundHours: e.target.value })} /></div>
            <div className="field"><label htmlFor="tr-reward">Winner reward</label><select id="tr-reward" value={tr.rewardItem} onChange={(e) => setTr({ ...tr, rewardItem: e.target.value })}><option value="title-champion">Champion title</option><option value="frame-champion">Champion frame</option><option value="">None</option></select></div>
          </div>
          <button className="btn small" onClick={() => void createTr()}>Create tournament</button>
        </details>
      )}

      <h3>Broadcasts</h3>
      {isAdmin && (
        <div className="grid-cards">
          <div className="field"><label htmlFor="bc-title">Title</label><input id="bc-title" value={bc.title} maxLength={120} onChange={(e) => setBc({ ...bc, title: e.target.value })} /></div>
          <div className="field"><label htmlFor="bc-body">Message</label><input id="bc-body" value={bc.body} maxLength={500} onChange={(e) => setBc({ ...bc, body: e.target.value })} /></div>
          <div className="field"><label htmlFor="bc-link">Link (a page on this site, like /events)</label><input id="bc-link" value={bc.link} onChange={(e) => setBc({ ...bc, link: e.target.value })} /></div>
          <div className="field"><label htmlFor="bc-aud">Audience</label><select id="bc-aud" value={bc.audience} onChange={(e) => setBc({ ...bc, audience: e.target.value })}><option value="everyone">Everyone</option><option value="players">Registered players</option><option value="guests">Guests</option></select></div>
          <button className="btn small" onClick={() => void send()}>Send in-app notice</button>
        </div>
      )}
      <ul className="small list">{bcs.map((b) => <li key={b.id}>{new Date(b.created_at).toLocaleString()}: <b>{b.title}</b> to {b.audience} ({b.recipients})</li>)}</ul>

      <h3>Achievements</h3>
      <table className="table"><thead><tr><th>Achievement</th><th>Game</th><th>XP</th><th /></tr></thead>
        <tbody>{achs.map((a) => (
          <tr key={a.id}><td>{a.name}<div className="small muted">{a.description}</div></td><td>{a.game ?? 'any'}</td><td>{a.xp}</td>
            <td>{isAdmin && <button className="btn ghost small" onClick={() => {
              const name = prompt('Name', a.name); if (!name) return;
              const description = prompt('Description', a.description) ?? a.description;
              const xp = Number(prompt('XP (0 to 500; applies to future unlocks only)', String(a.xp)) ?? a.xp);
              void run(() => api(`/admin/achievements/${a.id}`, { method: 'PATCH', body: { name, description, xp, reason } }), 'Achievement saved.');
            }}>Edit</button>}</td></tr>))}</tbody></table>
    </section>
  );
}
