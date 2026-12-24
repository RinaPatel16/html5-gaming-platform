'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';
import { GAMES_ORIGIN } from '@/lib/config';

interface QBuild { id: string; version: string; slug: string; title: string; studio: string; release_notes: string; rights_statement: string; ai_disclosure: string; ai_notes: string; appeal: string | null;
  check_report: { ok: boolean; findings: { level: string; message: string }[] } | null; cert_report: { ok: boolean; checks: { id: string; ok: boolean; detail: string }[] } | null }
interface Dev { slug: string; display_name: string; username: string; status: string; verified_at: string | null; featured_at?: string | null; games: number }
interface Appeal { id: string; message: string; slug: string; version: string; rejection_reasons: string[]; review_notes: string }

/** Developer accounts and the build review queue (ADM-012, DEV-004). Reviews use fixed reasons; rights and content safety are pass/fail gates. */
export function AdminDevelopers() {
  const [queue, setQueue] = useState<{ reasons: Record<string, string>; items: QBuild[] } | null>(null);
  const [devs, setDevs] = useState<Dev[]>([]);
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    try {
      setQueue(await api('/admin/dev-builds'));
      setDevs((await api<{ items: Dev[] }>('/admin/developers')).items);
      setAppeals((await api<{ items: Appeal[] }>('/admin/build-appeals')).items);
    } catch { setQueue(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  if (!queue) return null;
  return (
    <section className="card" aria-labelledby="adev-h">
      <h2 id="adev-h">Developer builds</h2>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {queue.items.length === 0 ? <p className="muted">No builds waiting for review.</p> : queue.items.map((b) => <Review key={b.id} b={b} reasons={queue.reasons} run={run} />)}

      <h3>Appeals</h3>
      {appeals.length === 0 ? <p className="muted">No open appeals.</p> : appeals.map((a) => <AppealRow key={a.id} a={a} run={run} />)}

      <TrustedReviewers />
      <DevlogQueue />
      <JamForm />

      <h3>Developer accounts</h3>
      <div className="field"><label htmlFor="adev-reason">Reason (audit log)</label><input id="adev-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <table className="table"><thead><tr><th>Developer</th><th>Account</th><th>Games</th><th>Status</th><th /></tr></thead>
        <tbody>{devs.map((d) => (
          <tr key={d.slug}><td>{d.display_name}{d.verified_at && ' ✓'}</td><td>{d.username}</td><td>{d.games}</td><td>{d.status}</td>
            <td className="row">
              <button className="btn ghost small" onClick={() => run(() => api(`/admin/developers/${d.slug}/${d.verified_at ? 'unverify' : 'verify'}`, { method: 'POST', body: { reason } }), 'Saved.')}>{d.verified_at ? 'Remove developer badge' : 'Verify developer'}</button>
              <button className="btn ghost small" onClick={() => run(() => api(`/admin/developers/${d.slug}/${d.status === 'suspended' ? 'reinstate' : 'suspend'}`, { method: 'POST', body: { reason } }), 'Saved.')}>{d.status === 'suspended' ? 'Reinstate developer' : 'Suspend developer'}</button>
              <button className="btn ghost small" onClick={() => run(() => api(`/admin/featured-developers/${d.slug}`, { method: 'POST', body: { featured: !d.featured_at, reason } }), 'Saved.')}>{d.featured_at ? 'Stop featuring' : 'Feature on home page'}</button>
            </td></tr>
        ))}</tbody></table>
    </section>
  );
}

function Review({ b, reasons, run }: { b: QBuild; reasons: Record<string, string>; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [rights, setRights] = useState(false);
  const [safe, setSafe] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  return (
    <article className="card stack" aria-label={`Review ${b.title} ${b.version}`}>
      <h3>{b.title} {b.version} <span className="muted small">by {b.studio}{b.appeal ? ` · appeal ${b.appeal}` : ''}</span></h3>
      <p className="small"><a href={`${GAMES_ORIGIN}/dev/${b.id}/index.html`} target="_blank" rel="noopener">Open the build</a> · Checks {b.check_report?.ok ? 'passed' : 'failed'} · Certification {b.cert_report?.ok ? 'passed' : 'failed'}</p>
      {b.release_notes && <p className="small">Changes: {b.release_notes}</p>}
      <p className="small"><strong>Rights statement:</strong> {b.rights_statement}</p>
      <p className="small"><strong>AI use:</strong> {b.ai_disclosure}{b.ai_notes ? `, ${b.ai_notes}` : ''}</p>
      {b.check_report && b.check_report.findings.length > 0 && <ul className="small">{b.check_report.findings.map((f, i) => <li key={i}>{f.level}: {f.message}</li>)}</ul>}
      <label className="row"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> The rights statement is believable and nothing looks copied</label>
      <label className="row"><input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> Content is safe for the stated age rating; no gambling, real-money or paid random rewards</label>
      <fieldset><legend className="small">If it needs changes, pick the reasons</legend>
        {Object.entries(reasons).map(([code, advice]) => (
          <label key={code} className="row small"><input type="checkbox" checked={picked.includes(code)} onChange={(e) => setPicked(e.target.checked ? [...picked, code] : picked.filter((c) => c !== code))} /> {code}: {advice}</label>
        ))}</fieldset>
      <div className="field"><label htmlFor={`rv-n-${b.id}`}>Note to the developer</label><textarea id={`rv-n-${b.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <CommunityAdvice buildId={b.id} run={run} />
      <div className="row">
        <button className="btn" onClick={() => run(() => api(`/admin/dev-builds/${b.id}/review`, { method: 'POST', body: { decision: 'approve', rightsConfirmed: rights, contentSafe: safe, notes } }), 'Approved. The developer can release it.')}>Approve</button>
        <button className="btn ghost" onClick={() => run(() => api(`/admin/dev-builds/${b.id}/review`, { method: 'POST', body: { decision: 'reject', reasons: picked, notes } }), 'Sent back with reasons.')}>Needs changes</button>
      </div>
    </article>
  );
}

function AppealRow({ a, run }: { a: Appeal; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  return (
    <div className="card stack">
      <p><strong>{a.slug} {a.version}</strong>: rejected for {a.rejection_reasons.join(', ')}. {a.review_notes}</p>
      <p className="small">Developer says: {a.message}</p>
      <div className="field"><label htmlFor={`apd-${a.id}`}>Decision note</label><input id={`apd-${a.id}`} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="row">
        <button className="btn small" onClick={() => run(() => api(`/admin/build-appeals/${a.id}/decide`, { method: 'POST', body: { decision: 'overturned', note } }), 'Overturned. The build is back in review.')}>Overturn</button>
        <button className="btn ghost small" onClick={() => run(() => api(`/admin/build-appeals/${a.id}/decide`, { method: 'POST', body: { decision: 'upheld', note } }), 'Rejection upheld.')}>Uphold</button>
      </div>
    </div>
  );
}

/** SOC-018: open a build to trusted community reviewers and read their weighted advice. */
function CommunityAdvice({ buildId, run }: { buildId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [t, setT] = useState<{ voters: number; quorum: number; approveWeight: number; concernsWeight: number; advice: string; concerns: string[] } | null>(null);
  useEffect(() => { void api<NonNullable<typeof t>>(`/admin/dev-builds/${buildId}/community`).then(setT).catch(() => undefined); }, [buildId]);
  return (
    <div className="small">
      <button className="btn ghost small" onClick={() => run(() => api(`/admin/dev-builds/${buildId}/community`, { method: 'POST', body: { open: true, reason: 'second opinion from trusted reviewers' } }), 'Opened to trusted reviewers.')}>Ask trusted reviewers</button>
      {t && t.voters > 0 && <p>Community advice: {t.advice.replace(/-/g, ' ')} ({t.voters} voters; approve weight {t.approveWeight}, concerns weight {t.concernsWeight}){t.concerns.length ? `. Concerns: ${t.concerns.join(' / ')}` : ''}</p>}
    </div>
  );
}

function TrustedReviewers() {
  const [f, setF] = useState({ username: '', reason: '' });
  const [msg, setMsg] = useState('');
  return (
    <form className="row" aria-label="Trusted reviewers" onSubmit={async (e) => { e.preventDefault(); try { await api(`/admin/users/${encodeURIComponent(f.username)}/trusted-reviewer`, { method: 'POST', body: { trusted: true, reason: f.reason } }); setMsg('Now a trusted reviewer.'); } catch (err) { setMsg((err as Error).message); } }}>
      <div className="field"><label htmlFor="tr-u">Make a trusted reviewer (username)</label><input id="tr-u" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
      <div className="field"><label htmlFor="tr-r">Reason</label><input id="tr-r" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
      <button className="btn small">Save</button>{msg && <span className="small" role="status">{msg}</span>}
    </form>
  );
}

function DevlogQueue() {
  const [items, setItems] = useState<{ id: string; title: string; body: string; slug: string; status: string; hold_reasons: string[]; reports: number }[]>([]);
  const load = useCallback(async () => setItems((await api<{ items: typeof items }>('/admin/devlogs')).items), []);
  useEffect(() => { void load(); }, [load]);
  if (!items.length) return null;
  const act = async (id: string, a: string) => { await api(`/admin/devlogs/${id}/${a}`, { method: 'POST', body: { reason: a === 'approve' ? 'checked, fine' : 'breaks the rules' } }); await load(); };
  return (
    <div className="stack"><h3>Devlogs to check</h3>
      {items.map((d) => <div key={d.id} className="card small"><strong>{d.slug}: {d.title}</strong> ({d.status}{d.hold_reasons.length ? `: ${d.hold_reasons.join(', ')}` : ''}{d.reports ? `, ${d.reports} reports` : ''})<p>{d.body}</p>
        <div className="row"><button className="btn small" onClick={() => act(d.id, 'approve')}>Publish</button><button className="btn ghost small" onClick={() => act(d.id, 'hide')}>Hide</button><button className="btn ghost small" onClick={() => act(d.id, 'remove')}>Remove</button></div></div>)}
    </div>
  );
}

function JamForm() {
  const [f, setF] = useState({ slug: '', title: '', theme: '', description: '', rules: '', submitFrom: '', submitUntil: '', voteUntil: '', reason: '' });
  const [msg, setMsg] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <details><summary>Create a game jam</summary>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); try { await api('/admin/jams', { method: 'POST', body: { ...f, publish: true } }); setMsg('Jam published.'); } catch (err) { setMsg((err as Error).message); } }}>
        {[['slug', 'Address'], ['title', 'Title'], ['theme', 'Theme'], ['description', 'Description'], ['rules', 'Rules (no cash prizes)'], ['reason', 'Reason (audit log)']].map(([k, l]) => <div key={k} className="field"><label htmlFor={`jam-${k}`}>{l}</label><input id={`jam-${k}`} value={(f as Record<string, string>)[k]} onChange={set(k)} /></div>)}
        {[['submitFrom', 'Entries open'], ['submitUntil', 'Entries close'], ['voteUntil', 'Voting closes']].map(([k, l]) => <div key={k} className="field"><label htmlFor={`jam-${k}`}>{l}</label><input id={`jam-${k}`} type="datetime-local" value={(f as Record<string, string>)[k]} onChange={set(k)} /></div>)}
        <button className="btn small">Publish jam</button>{msg && <span className="small" role="status">{msg}</span>}
      </form>
    </details>
  );
}
