'use client';
/**
 * Developer portal (DEV-001..005, DEV-011, DEV-013, DEV-016): sign-up, studios, games, build upload,
 * automatic checks, browser certification, review status with reasons, appeals, playtest keys and staged release.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError, getMe } from '@/lib/client-api';
import { API_URL } from '@/lib/config';

interface Build { id: string; version: string; status: string; createdAt: string; rejectionReasons: string[] }
interface DevGame { id: string; studio_id: string; slug: string; title: string; status: string; live_build_id: string | null; rollout_build_id: string | null; rollout_percent: number; builds: Build[] | null }
interface Me { developer: { slug: string; displayName: string; bio: string; verified: boolean }; studios: { id: string; slug: string; name: string; role: string }[]; games: DevGame[]; rules: Record<string, number>; rejectionReasons: Record<string, string> }
interface Finding { level: 'fail' | 'warn' | 'info'; code: string; message: string; file?: string }
interface BuildDetail { id: string; version: string; status: string; checkReport: { ok: boolean; findings: Finding[]; files: number; sizeBytes: number } | null; certReport: { ok: boolean; checks: { id: string; ok: boolean; detail: string }[] } | null;
  rejection: { reasons: { code: string; advice: string }[]; notes: string } | null; appeal: { status: string; message: string; decision_note: string | null } | null }

const STATUS: Record<string, string> = { failed_checks: 'Failed checks', ready: 'Checked, not certified yet', in_review: 'In review', approved: 'Approved', rejected: 'Needs changes', live: 'Live', retired: 'Retired' };
const CATEGORIES = ['arcade', 'puzzle', 'action', 'casual', 'strategy', 'word', 'cards', 'sports', 'racing', 'board'];

export function DevPortal() {
  const [state, setState] = useState<'loading' | 'signed-out' | 'closed' | 'register' | 'ready'>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const u = await getMe();
    if (!u || u.kind !== 'player') { setState('signed-out'); return; }
    try { setMe(await api<Me>('/dev/me')); setState('ready'); }
    catch (e) { setState(e instanceof ApiError && e.status === 404 ? 'closed' : 'register'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };

  return (
    <div className="stack">
      <h1>Developer portal</h1>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {state === 'loading' && <p className="muted">Loading…</p>}
      {state === 'signed-out' && <p>Developers need a full account. <Link href="/login?next=/developers">Sign in</Link> or <Link href="/register">create an account</Link> first.</p>}
      {state === 'closed' && <p className="muted">The developer portal is not open yet. Check back soon.</p>}
      {state === 'register' && <Register onDone={(t) => run(async () => t, 'Welcome! Your developer profile and studio are ready.')} />}
      {state === 'ready' && me && <Dashboard me={me} run={run} />}
    </div>
  );
}

function Register({ onDone }: { onDone: (p: Promise<unknown>) => void }) {
  const [f, setF] = useState({ slug: '', displayName: '', bio: '', agreeTerms: false });
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); onDone(api('/dev/register', { method: 'POST', body: f })); }} aria-labelledby="dreg-h">
      <h2 id="dreg-h">Become a developer</h2>
      <p className="small muted">You must be 18 or older. Your developer name is public. Names that copy another studio or look official are refused.</p>
      <div className="field"><label htmlFor="dreg-name">Developer name</label><input id="dreg-name" required value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></div>
      <div className="field"><label htmlFor="dreg-slug">Profile address</label><input id="dreg-slug" required pattern="[a-z0-9-]{3,40}" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /><small className="muted">Lowercase letters, numbers and dashes.</small></div>
      <div className="field"><label htmlFor="dreg-bio">About you (optional)</label><textarea id="dreg-bio" maxLength={600} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></div>
      <label className="row"><input type="checkbox" checked={f.agreeTerms} onChange={(e) => setF({ ...f, agreeTerms: e.target.checked })} /> I agree to the developer terms (draft, pending legal review).</label>
      <button className="btn">Create developer profile</button>
    </form>
  );
}

function Dashboard({ me, run }: { me: Me; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [studio, setStudio] = useState(me.studios[0]?.id ?? '');
  const [newGame, setNewGame] = useState(false);
  return (
    <>
      <section className="card">
        <h2>{me.developer.displayName} {me.developer.verified && <span className="badge" title="Checked by staff">Verified</span>}</h2>
        <p className="small"><Link href={`/developers/${me.developer.slug}`}>Public profile</Link> · <a href="/developers/inspector">SDK inspector</a> · Uploads up to {me.rules.maxZipMB} MB and {me.rules.maxFiles} files · Wait {me.rules.resubmitCooldownHours} h after a rejection before submitting again</p>
        {me.studios.length > 1 && <div className="field"><label htmlFor="dev-studio">Studio</label><select id="dev-studio" value={studio} onChange={(e) => setStudio(e.target.value)}>{me.studios.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}</select></div>}
        <StudioMembers studioId={studio} role={me.studios.find((s) => s.id === studio)?.role ?? 'viewer'} run={run} />
      </section>
      <section className="stack" aria-labelledby="dg-h">
        <div className="row"><h2 id="dg-h">Your games</h2><button className="btn small" onClick={() => setNewGame(!newGame)}>{newGame ? 'Cancel' : 'Add a game'}</button></div>
        {newGame && <NewGame studioId={studio} run={async (f, ok) => { await run(f, ok); setNewGame(false); }} />}
        {me.games.length === 0 && !newGame && <p className="muted">No games yet.</p>}
        {me.games.map((g) => <GameCardDev key={g.id} g={g} run={run} />)}
      </section>
    </>
  );
}

function StudioMembers({ studioId, role, run }: { studioId: string; role: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [items, setItems] = useState<{ username: string; role: string }[]>([]);
  const [add, setAdd] = useState({ username: '', role: 'developer' });
  useEffect(() => { if (studioId) void api<{ items: { username: string; role: string }[] }>(`/dev/studios/${studioId}/members`).then((r) => setItems(r.items)).catch(() => undefined); }, [studioId]);
  const canManage = role === 'owner' || role === 'admin';
  return (
    <details>
      <summary>Studio members ({items.length})</summary>
      <ul>{items.map((m) => <li key={m.username}>{m.username}: {m.role}</li>)}</ul>
      {canManage && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/dev/studios/${studioId}/members`, { method: 'POST', body: add }), 'Member added.'); }}>
          <div className="field"><label htmlFor="sm-user">Username (must be a developer)</label><input id="sm-user" value={add.username} onChange={(e) => setAdd({ ...add, username: e.target.value })} /></div>
          <div className="field"><label htmlFor="sm-role">Role</label><select id="sm-role" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}><option value="admin">Admin</option><option value="developer">Developer</option><option value="viewer">Viewer</option></select></div>
          <button className="btn small">Add</button>
        </form>
      )}
    </details>
  );
}

function NewGame({ studioId, run }: { studioId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [f, setF] = useState({ slug: '', title: '', shortDescription: '', description: '', howToPlay: '', category: 'arcade', orientation: 'any', devices: ['desktop', 'mobile'], inputs: ['mouse', 'touch'], sessionMinutes: 5, difficulty: 'easy', rightsStatement: '', aiDisclosure: 'none', aiNotes: '' });
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card stack" aria-label="New game" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/dev/studios/${studioId}/games`, { method: 'POST', body: { ...f, sessionMinutes: Number(f.sessionMinutes) } }), 'Game created as a draft. Upload a build next.'); }}>
      <div className="field"><label htmlFor="ng-title">Title</label><input id="ng-title" required value={f.title} onChange={set('title')} /></div>
      <div className="field"><label htmlFor="ng-slug">Game address</label><input id="ng-slug" required pattern="[a-z0-9-]{2,60}" value={f.slug} onChange={set('slug')} /></div>
      <div className="field"><label htmlFor="ng-short">Short description</label><input id="ng-short" required value={f.shortDescription} onChange={set('shortDescription')} /></div>
      <div className="field"><label htmlFor="ng-desc">Description</label><textarea id="ng-desc" required value={f.description} onChange={set('description')} /></div>
      <div className="field"><label htmlFor="ng-how">How to play</label><textarea id="ng-how" required value={f.howToPlay} onChange={set('howToPlay')} /></div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div className="field"><label htmlFor="ng-cat">Category</label><select id="ng-cat" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div className="field"><label htmlFor="ng-or">Orientation</label><select id="ng-or" value={f.orientation} onChange={set('orientation')}><option value="any">Any</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></div>
        <div className="field"><label htmlFor="ng-diff">Difficulty</label><select id="ng-diff" value={f.difficulty} onChange={set('difficulty')}><option>easy</option><option>medium</option><option>hard</option></select></div>
        <div className="field"><label htmlFor="ng-min">Minutes per session</label><input id="ng-min" type="number" min={1} max={240} value={f.sessionMinutes} onChange={set('sessionMinutes')} /></div>
      </div>
      <div className="field"><label htmlFor="ng-rights">Rights statement</label><textarea id="ng-rights" required minLength={30} value={f.rightsStatement} onChange={set('rightsStatement')} /><small className="muted">Say who made the code, art, sound and fonts, and under what licence. Reviewers check this.</small></div>
      <div className="field"><label htmlFor="ng-ai">AI use</label><select id="ng-ai" value={f.aiDisclosure} onChange={set('aiDisclosure')}><option value="none">No AI-generated content</option><option value="assets">Some art, sound or text made with AI tools</option><option value="code">Some code written with AI tools</option><option value="assets-and-code">Both</option></select><small className="muted">Shown to players on the game page.</small></div>
      <button className="btn">Create game</button>
    </form>
  );
}

function GameCardDev({ g, run }: { g: DevGame; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [percent, setPercent] = useState('100');
  const [health, setHealth] = useState<{ builds: { id: string; version: string; ok: number; failed: number }[] } | null>(null);
  const upload = async () => {
    if (!file) throw new Error('Choose a zip file');
    const res = await fetch(`${API_URL}/api/v1/dev/games/${g.id}/builds?version=${encodeURIComponent(version)}&notes=${encodeURIComponent(notes)}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/zip', 'x-h5-client': 'web' }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? `Upload failed (${res.status})`);
    setOpen(data.id);
    return data;
  };
  return (
    <article className="card stack" aria-label={g.title} data-testid={`dev-game-${g.slug}`}>
      <h3>{g.title} <span className="badge">{g.status === 'published' ? 'Published' : 'Draft'}</span></h3>
      {g.status === 'published' && <p className="small"><Link href={`/game/${g.slug}`}>Game page</Link>{g.rollout_build_id && ` · Staged release at ${g.rollout_percent}%`}</p>}
      <form className="row" style={{ flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void run(upload, 'Build uploaded and checked.'); }}>
        <div className="field"><label htmlFor={`up-v-${g.id}`}>Version</label><input id={`up-v-${g.id}`} required placeholder="1.0.0" pattern="\d+\.\d+\.\d+" value={version} onChange={(e) => setVersion(e.target.value)} /></div>
        <div className="field"><label htmlFor={`up-n-${g.id}`}>What changed</label><input id={`up-n-${g.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="field"><label htmlFor={`up-f-${g.id}`}>Build (.zip with index.html)</label><input id={`up-f-${g.id}`} type="file" accept=".zip,application/zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        <button className="btn">Upload</button>
      </form>
      <table className="table"><thead><tr><th>Version</th><th>Status</th><th /></tr></thead>
        <tbody>{(g.builds ?? []).map((b) => (
          <tr key={b.id}><td>{b.version}{b.id === g.live_build_id && ' (live)'}{b.id === g.rollout_build_id && ` (${g.rollout_percent}%)`}</td><td>{STATUS[b.status] ?? b.status}</td>
            <td><button className="btn ghost small" onClick={() => setOpen(open === b.id ? null : b.id)}>{open === b.id ? 'Close' : 'Details'}</button></td></tr>
        ))}</tbody></table>
      {open && <BuildPanel id={open} gameId={g.id} run={run} percent={percent} setPercent={setPercent} />}
      <div className="row">
        {g.live_build_id && <button className="btn ghost small" onClick={() => run(() => api(`/dev/games/${g.id}/rollback`, { method: 'POST' }), 'Rolled back to the previous build.')}>Roll back</button>}
        <button className="btn ghost small" onClick={async () => setHealth(await api(`/dev/games/${g.id}/health`))}>Load health (7 days)</button>
      </div>
      {health && <ul className="small">{health.builds.map((b) => <li key={b.id}>{b.version}: {b.ok} loaded, {b.failed} failed</li>)}</ul>}
      <Analytics gameId={g.id} />
      <ServerKeys gameId={g.id} run={run} />
    </article>
  );
}

function BuildPanel({ id, gameId, run, percent, setPercent }: { id: string; gameId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void>; percent: string; setPercent: (v: string) => void }) {
  const [b, setB] = useState<BuildDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [appeal, setAppeal] = useState('');
  const [key, setKey] = useState<{ link: string } | null>(null);
  const load = useCallback(async () => setB(await api<BuildDetail>(`/dev/builds/${id}`)), [id]);
  useEffect(() => { void load(); }, [load]);
  if (!b) return <p className="muted">Loading build…</p>;
  const act = async (f: () => Promise<unknown>, ok: string) => { setBusy(true); await run(f, ok); setBusy(false); await load(); };
  return (
    <div className="card stack" data-testid="build-panel">
      <h4>Build {b.version}: {STATUS[b.status] ?? b.status}</h4>
      {b.checkReport && (
        <div><strong>File checks: {b.checkReport.ok ? 'passed' : 'failed'}</strong>
          <ul className="small">{b.checkReport.findings.map((f, i) => <li key={i} className={f.level === 'fail' ? 'error-text' : undefined}>{f.level === 'fail' ? 'Blocked' : f.level === 'warn' ? 'Warning' : 'Note'}: {f.message}{f.file ? ` (${f.file})` : ''}</li>)}</ul></div>
      )}
      {b.certReport && (
        <div><strong>Browser certification: {b.certReport.ok ? 'passed' : 'failed'}</strong>
          <ul className="small" data-testid="cert-checks">{b.certReport.checks.map((c) => <li key={c.id}>{c.ok ? 'Pass' : 'Fail'}: {c.detail}</li>)}</ul></div>
      )}
      {b.rejection && (
        <div className="notice"><strong>What to change</strong>
          <ul>{b.rejection.reasons.map((r) => <li key={r.code}>{r.advice}</li>)}</ul>{b.rejection.notes && <p>Reviewer note: {b.rejection.notes}</p>}
          {b.appeal ? <p>Appeal: {b.appeal.status}{b.appeal.decision_note ? `, ${b.appeal.decision_note}` : ''}</p> : (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/dev/builds/${id}/appeal`, { method: 'POST', body: { message: appeal } }), 'Appeal sent. A different reviewer will look at it.'); }}>
              <div className="field"><label htmlFor="ap-msg">Appeal (if you think the review was wrong)</label><textarea id="ap-msg" minLength={20} value={appeal} onChange={(e) => setAppeal(e.target.value)} /></div>
              <button className="btn ghost small">Send appeal</button>
            </form>)}
        </div>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {b.status === 'ready' && <button className="btn" disabled={busy} onClick={() => act(() => api(`/dev/builds/${id}/certify`, { method: 'POST' }), 'Certification finished.')}>{busy ? 'Testing in a browser…' : 'Run certification'}</button>}
        {b.status === 'ready' && b.certReport?.ok && <button className="btn" disabled={busy} onClick={() => act(() => api(`/dev/builds/${id}/submit`, { method: 'POST' }), 'Submitted for review.')}>Submit for review</button>}
        {b.status !== 'failed_checks' && <button className="btn ghost" onClick={async () => { const p = await api<{ token: string; url: string }>(`/dev/builds/${id}/preview`, { method: 'POST' }); window.open(`${p.url}?t=${encodeURIComponent(p.token)}`, '_blank', 'noopener'); }}>Preview</button>}
        {b.status !== 'failed_checks' && <button className="btn ghost" onClick={() => act(async () => setKey(await api(`/dev/builds/${id}/keys`, { method: 'POST', body: { label: 'Playtest', days: 7, maxUses: 50 } })), 'Playtest link made. It works for 7 days and 50 players.')}>Make playtest link</button>}
      </div>
      {key && <p className="small">Playtest link (copy it now): <code data-testid="playtest-link">{`${location.origin}${key.link}`}</code></p>}
      {(b.status === 'approved' || b.status === 'live') && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/dev/games/${gameId}/release`, { method: 'POST', body: { buildId: id, percent: Number(percent) } }), 'Released.'); }}>
          <div className="field"><label htmlFor="rel-pct">Share of players</label><select id="rel-pct" value={percent} onChange={(e) => setPercent(e.target.value)}><option value="5">5%</option><option value="25">25%</option><option value="50">50%</option><option value="100">Everyone</option></select></div>
          <button className="btn">Release</button>
        </form>
      )}
    </div>
  );
}

interface Stats { days: number; minCohort: number; totals: { plays: number; players: number | null; finishRate: number | null }; daily: { day: string; plays: number; players: number | null; avgSeconds: number; loadsOk: number; loadsFailed: number }[]; revenue: { enabled: boolean; note: string } }
/** DEV-006: plays, players and load health for the last 30 days. Small player counts are hidden to protect privacy. */
function Analytics({ gameId }: { gameId: string }) {
  const [s, setS] = useState<Stats | null>(null);
  const [usage, setUsage] = useState<{ players: number; keys: number; bytes: number } | null>(null);
  return (
    <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !s) { void api<Stats>(`/dev/games/${gameId}/analytics?days=30`).then(setS); void api<{ players: number; keys: number; bytes: number }>(`/dev/games/${gameId}/data-usage`).then(setUsage); } }}>
      <summary>Analytics (30 days)</summary>
      {s && (
        <div className="stack small" data-testid="dev-analytics">
          <p>{s.totals.plays} plays · {s.totals.players === null ? `fewer than ${s.minCohort}` : s.totals.players} players · {s.totals.finishRate === null ? 'no runs yet' : `${s.totals.finishRate}% finished`}</p>
          <table className="table"><thead><tr><th>Day</th><th>Plays</th><th>Players</th><th>Avg time</th><th>Loads (failed)</th></tr></thead>
            <tbody>{s.daily.filter((d) => d.plays || d.loadsOk || d.loadsFailed).slice(-14).map((d) => <tr key={d.day}><td>{String(d.day).slice(0, 10)}</td><td>{d.plays}</td><td>{d.players ?? `<${s.minCohort}`}</td><td>{d.avgSeconds} s</td><td>{d.loadsOk} ({d.loadsFailed})</td></tr>)}</tbody></table>
          <p className="muted">{s.revenue.note} The same numbers are available to your server at GET /api/v1/dev-api/analytics.</p>
          {usage && <p>Player data stored: {usage.keys} values from {usage.players} players ({Math.round(usage.bytes / 1024)} KB).</p>}
        </div>
      )}
    </details>
  );
}

/** Server keys for the developer's own backend: identity checks (DEV-007) and the analytics API (DEV-006). */
function ServerKeys({ gameId, run }: { gameId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [items, setItems] = useState<{ id: string; label: string; created_at: string; last_used_at: string | null; revoked_at: string | null }[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const load = async () => setItems((await api<{ items: NonNullable<typeof items> }>(`/dev/games/${gameId}/api-keys`)).items);
  return (
    <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !items) void load(); }}>
      <summary>Server keys</summary>
      <p className="small muted">For your own server only, never inside game files. Your server checks a player&apos;s identity token with POST /api/v1/dev-api/identity/verify.</p>
      {fresh && <p className="small">New key (copy it now, it is not shown again): <code data-testid="server-key">{fresh}</code></p>}
      <ul className="small">{(items ?? []).map((k) => <li key={k.id}>{k.label}: {k.revoked_at ? 'revoked' : k.last_used_at ? `last used ${String(k.last_used_at).slice(0, 10)}` : 'not used yet'} {!k.revoked_at && <button className="btn ghost small" onClick={() => run(async () => { await api(`/dev/api-keys/${k.id}`, { method: 'DELETE' }); await load(); }, 'Key revoked.')}>Revoke</button>}</li>)}</ul>
      <button className="btn ghost small" onClick={() => run(async () => { setFresh((await api<{ key: string }>(`/dev/games/${gameId}/api-keys`, { method: 'POST', body: { label: 'Server' } })).key); await load(); }, 'Server key created.')}>Create a server key</button>
    </details>
  );
}
