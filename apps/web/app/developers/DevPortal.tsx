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
interface DevGame { id: string; studio_id: string; slug: string; title: string; status: string; live_build_id: string | null; rollout_build_id: string | null; rollout_percent: number; allow_distribution?: boolean; builds: Build[] | null }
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
      <p className="small"><Link href="/developers/academy">New here? The developer academy has starter games and guides.</Link></p>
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
        <p className="small"><Link href={`/developers/${me.developer.slug}`}>Public profile</Link> · <a href="/developers/inspector">SDK inspector</a> · <Link href="/developers/academy">Academy</Link> · Uploads up to {me.rules.maxZipMB} MB and {me.rules.maxFiles} files · Wait {me.rules.resubmitCooldownHours} h after a rejection before submitting again</p>
        {me.studios.length > 1 && <div className="field"><label htmlFor="dev-studio">Studio</label><select id="dev-studio" value={studio} onChange={(e) => setStudio(e.target.value)}>{me.studios.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}</select></div>}
        <StudioMembers studioId={studio} role={me.studios.find((s) => s.id === studio)?.role ?? 'viewer'} run={run} />
      </section>
      <section className="stack" aria-labelledby="dg-h">
        <div className="row"><h2 id="dg-h">Your games</h2><button className="btn small" onClick={() => setNewGame(!newGame)}>{newGame ? 'Cancel' : 'Add a game'}</button></div>
        {newGame && <NewGame studioId={studio} run={async (f, ok) => { await run(f, ok); setNewGame(false); }} />}
        {me.games.length === 0 && !newGame && <p className="muted">No games yet.</p>}
        {me.games.map((g) => <GameCardDev key={g.id} g={g} run={run} />)}
      </section>
      <CollectionForm run={run} />
      <StorePanel studioId={studio} games={me.games.filter((g) => g.studio_id === studio)} run={run} />
      <JamEntry games={me.games.filter((g) => g.status === 'published')} run={run} />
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
      <label className="row small"><input type="checkbox" checked={!!g.allow_distribution} onChange={(e) => void run(() => api(`/dev/games/${g.id}`, { method: 'PATCH', body: { allowDistribution: e.target.checked } }), e.target.checked ? 'Partner sites may now offer this game.' : 'Partner sites can no longer offer this game.')} /> Let verified partner sites offer this game (embeds and the partner API). Studio owners and admins only.</label>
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
      <DevlogForm gameId={g.id} run={run} />
      <ThumbTest gameId={g.id} run={run} />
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
      {b.status === 'approved' && <AudienceTest buildId={id} run={act} />}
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

/** DEV-012: post a devlog. Followers of the game are told; posts with links or contact details wait for a moderator. */
function DevlogForm({ gameId, run }: { gameId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [f, setF] = useState({ title: '', body: '' });
  return (
    <details><summary>Write a devlog</summary>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ status: string; note?: string }>(`/dev/games/${gameId}/devlogs`, { method: 'POST', body: f }); if (r.note) throw new Error(r.note); setF({ title: '', body: '' }); }, 'Devlog posted. Followers were told.'); }}>
        <div className="field"><label htmlFor={`dl-t-${gameId}`}>Title</label><input id={`dl-t-${gameId}`} required minLength={3} maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="field"><label htmlFor={`dl-b-${gameId}`}>Post</label><textarea id={`dl-b-${gameId}`} required minLength={10} maxLength={8000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></div>
        <button className="btn small">Post</button>
      </form>
    </details>
  );
}

interface ThumbRes { status: string; minViews: number; a: { views: number; clicks: number; ctrPct: number }; b: { views: number; clicks: number; ctrPct: number }; pValue: number | null; better: 'a' | 'b' | null; pathB: string }
/** DEV-019: test a second thumbnail against the current one. */
function ThumbTest({ gameId, run }: { gameId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [res, setRes] = useState<ThumbRes | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const load = async () => setRes(await api<ThumbRes>(`/dev/games/${gameId}/thumb-test`).catch(() => null));
  return (
    <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) void load(); }}><summary>Thumbnail test</summary>
      {res && (
        <div className="small stack">
          <p>Current picture: {res.a.views} views, {res.a.ctrPct}% clicked. New picture: {res.b.views} views, {res.b.ctrPct}% clicked.</p>
          <p>{res.better ? `The ${res.better === 'b' ? 'new' : 'current'} picture does better (p = ${res.pValue}).` : `No clear winner yet (needs ${res.minViews} views of each and a clear difference).`}</p>
          {res.status === 'running' && <div className="row"><button className="btn ghost small" onClick={() => run(async () => { await api(`/dev/games/${gameId}/thumb-test/end`, { method: 'POST', body: { keep: 'a' } }); await load(); }, 'Kept the current picture.')}>Keep current</button><button className="btn ghost small" onClick={() => run(async () => { await api(`/dev/games/${gameId}/thumb-test/end`, { method: 'POST', body: { keep: 'b' } }); await load(); }, 'Switched to the new picture.')}>Use new</button></div>}
        </div>
      )}
      {(!res || res.status !== 'running') && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => {
          if (!file) throw new Error('Choose a PNG, JPEG or WebP picture');
          const r = await fetch(`${API_URL}/api/v1/dev/games/${gameId}/thumb-test`, { method: 'POST', credentials: 'include', headers: { 'content-type': file.type || 'image/png', 'x-h5-client': 'web' }, body: file });
          if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error?.message ?? 'Upload failed');
          await load();
        }, 'Test started. Half of players now see the new picture.'); }}>
          <div className="field"><label htmlFor={`tt-${gameId}`}>New thumbnail (PNG, JPEG or WebP, 300 KB max)</label><input id={`tt-${gameId}`} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
          <button className="btn small">Start test</button>
        </form>
      )}
    </details>
  );
}

interface Aud { status: string; cohort: number; thresholds: { minFinishPct: number; maxFailPct: number; minLikePct: number }; funnel: { offered: number; opened: number; loaded: number; failed: number; finished: number; finishPct: number; failPct: number; likePct: number } }
/** DEV-018: try an approved build with a cohort of opted-in players before release. */
function AudienceTest({ buildId, run }: { buildId: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [t, setT] = useState<Aud | null>(null);
  const [cohort, setCohort] = useState('20');
  useEffect(() => { void api<Aud>(`/dev/builds/${buildId}/audience-test`).then(setT).catch(() => setT(null)); }, [buildId]);
  if (t) return (
    <div className="small" data-testid="audience-test">
      <strong>Audience test: {t.status}</strong> ({t.funnel.opened} of {t.cohort} testers)
      <p>Offered {t.funnel.offered} · opened {t.funnel.opened} · loaded {t.funnel.loaded} · failed {t.funnel.failed} · finished {t.funnel.finished}</p>
      <p>Finished {t.funnel.finishPct}% (need {t.thresholds.minFinishPct}%) · failed to load {t.funnel.failPct}% (max {t.thresholds.maxFailPct}%) · liked {t.funnel.likePct}% (need {t.thresholds.minLikePct}%)</p>
    </div>
  );
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => setT(await api<Aud>(`/dev/builds/${buildId}/audience-test`, { method: 'POST', body: { cohort: Number(cohort) } })), 'Audience test started.'); }}>
      <div className="field"><label htmlFor={`aud-${buildId}`}>Audience test with</label><select id={`aud-${buildId}`} value={cohort} onChange={(e) => setCohort(e.target.value)}><option value="10">10 players</option><option value="20">20 players</option><option value="50">50 players</option></select></div>
      <button className="btn ghost small">Start audience test</button>
    </form>
  );
}

/** DIS-029: a collection of games you recommend, shown on your profile. */
function CollectionForm({ run }: { run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [f, setF] = useState({ slug: '', title: '', description: '', games: '' });
  return (
    <details className="card"><summary>Make a collection of games you recommend</summary>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ note?: string }>('/dev/collections', { method: 'POST', body: { ...f, games: f.games.split(/[\s,]+/).filter(Boolean) } }); if (r.note) throw new Error(r.note); }, 'Collection saved. It is on your profile.'); }}>
        <div className="field"><label htmlFor="col-t">Title</label><input id="col-t" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="field"><label htmlFor="col-s">Address</label><input id="col-s" required pattern="[a-z0-9-]{2,60}" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></div>
        <div className="field"><label htmlFor="col-d">Description</label><input id="col-d" maxLength={600} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <div className="field"><label htmlFor="col-g">Game addresses (separated by commas)</label><input id="col-g" required value={f.games} onChange={(e) => setF({ ...f, games: e.target.value })} /></div>
        <button className="btn small">Save collection</button>
      </form>
    </details>
  );
}

/** DEV-015: enter a released game in a jam that is taking entries. */
function JamEntry({ games, run }: { games: DevGame[]; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [jams, setJams] = useState<{ slug: string; title: string; phase: string }[]>([]);
  const [pick, setPick] = useState({ jam: '', game: '' });
  useEffect(() => { void api<{ items: { slug: string; title: string; phase: string }[] }>('/jams').then((r) => setJams(r.items.filter((j) => j.phase === 'submissions'))).catch(() => undefined); }, []);
  if (!jams.length || !games.length) return null;
  return (
    <form className="card row" aria-label="Enter a jam" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/jams/${pick.jam}/entries`, { method: 'POST', body: { devGameId: pick.game } }), 'Entered.'); }}>
      <div className="field"><label htmlFor="je-j">Jam</label><select id="je-j" value={pick.jam} onChange={(e) => setPick({ ...pick, jam: e.target.value })}><option value="">Choose</option>{jams.map((j) => <option key={j.slug} value={j.slug}>{j.title}</option>)}</select></div>
      <div className="field"><label htmlFor="je-g">Game</label><select id="je-g" value={pick.game} onChange={(e) => setPick({ ...pick, game: e.target.value })}><option value="">Choose</option>{games.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select></div>
      <button className="btn small">Enter</button>
    </form>
  );
}

interface StoreData {
  studio: { store_theme: string; store_tagline: string; slug: string };
  contracts: { id: string; version: number; platform_share_bp: number; hold_days: number; terms: string; status: string }[];
  products: { id: string; kind: string; title: string; status: string; pricing: string; price_minor: number; currency: string; owners: number; asset_sha256: string | null; game_slug: string | null }[];
  sales: { currency: string; gross: number; creator: number; platform: number; available: number; on_hold: number }[];
  payouts: { id: string; period_end: string; amount_minor: number; currency: string; status: string }[];
}
const fmt = (m: number, c: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: c }).format(m / 100);
/** Store (MKT-001..005): revenue-share contract, storefront theme, products with fixed or pay-what-you-want prices, sales and payouts. */
function StorePanel({ studioId, games, run }: { studioId: string; games: DevGame[]; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [d, setD] = useState<StoreData | null>(null);
  const [closed, setClosed] = useState(false);
  const [f, setF] = useState({ kind: 'game', gameSlug: '', title: '', description: '', pricing: 'fixed', price: '', suggested: '', licence: '' });
  const [theme, setTheme] = useState({ theme: 'classic', tagline: '' });
  const load = useCallback(async () => {
    if (!studioId) return;
    try {
      await api('/store');
      const x = await api<StoreData>(`/dev/studios/${studioId}/store`);
      setD(x); setTheme({ theme: x.studio.store_theme, tagline: x.studio.store_tagline });
    } catch { setClosed(true); }
  }, [studioId]);
  useEffect(() => { void load(); }, [load]);
  if (closed || !d) return null;
  const act = (fn: () => Promise<unknown>, ok: string) => run(async () => { await fn(); await load(); }, ok);
  const offered = d.contracts.find((c) => c.status === 'offered');
  const active = d.contracts.find((c) => c.status === 'accepted');
  const upload = (id: string) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await act(async () => {
      const res = await fetch(`${API_URL}/api/v1/dev/products/${id}/asset`, { method: 'POST', credentials: 'include', headers: { 'x-h5-client': 'web', 'Content-Type': 'application/zip' }, body: file });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.findings?.map((x: Finding) => x.message).join('; ') ?? j.error?.message ?? 'Upload failed'); }
    }, 'Asset pack uploaded and checked.');
  };
  return (
    <section className="card stack" aria-labelledby="dst-h">
      <h2 id="dst-h">Store</h2>
      <p className="notice warn small">Test mode: payments and payouts use the test provider; no money moves.</p>
      <h3>Revenue share</h3>
      {active ? <p>Contract version {active.version}: the platform keeps {active.platform_share_bp / 100}% and you get {100 - active.platform_share_bp / 100}%. Money is held {active.hold_days} days before payout.</p> : <p className="muted">No accepted contract yet. You can list items once you accept one.</p>}
      {offered && <div className="card stack"><strong>Offer: version {offered.version}</strong><p className="small">Platform share {offered.platform_share_bp / 100}%, held {offered.hold_days} days.</p><p className="small" style={{ whiteSpace: 'pre-wrap' }}>{offered.terms}</p>
        <div className="row"><button className="btn small" onClick={() => void act(() => api(`/dev/contracts/${offered.id}/accept`, { method: 'POST' }), 'Contract accepted.')}>Accept contract</button><button className="btn ghost small" onClick={() => void act(() => api(`/dev/contracts/${offered.id}/decline`, { method: 'POST' }), 'Contract declined.')}>Decline contract</button></div></div>}
      <h3>Your storefront</h3>
      <div className="row">
        <div className="field"><label htmlFor="st-theme">Theme</label><select id="st-theme" value={theme.theme} onChange={(e) => setTheme({ ...theme, theme: e.target.value })}>{['classic', 'midnight', 'meadow', 'sunrise', 'arcade'].map((t) => <option key={t} value={t}>{t[0]!.toUpperCase() + t.slice(1)}</option>)}</select></div>
        <div className="field"><label htmlFor="st-tag">Tagline</label><input id="st-tag" maxLength={140} value={theme.tagline} onChange={(e) => setTheme({ ...theme, tagline: e.target.value })} /></div>
        <button className="btn small" onClick={() => void act(() => api(`/dev/studios/${studioId}/store`, { method: 'PUT', body: theme }), 'Storefront saved.')}>Save storefront</button>
        <Link href={`/store/studio/${d.studio.slug}`}>View storefront</Link>
      </div>
      <h3>Items</h3>
      {d.products.length > 0 && <table className="table"><thead><tr><th>Item</th><th>Price</th><th>Status</th><th>Owners</th><th /></tr></thead><tbody>{d.products.map((p) => (
        <tr key={p.id}><td>{p.title}<div className="small muted">{p.kind === 'game' ? 'Game' : 'Asset pack'}</div></td><td>{p.pricing === 'pwyw' ? `From ${fmt(p.price_minor, p.currency)}` : fmt(p.price_minor, p.currency)}</td><td>{p.status}</td><td>{p.owners}</td>
          <td className="row">{p.kind === 'asset-pack' && <label className="btn ghost small">{p.asset_sha256 ? 'Replace files' : 'Upload files'}<input type="file" accept=".zip" className="sr-only" onChange={upload(p.id)} aria-label={`Upload the zip for ${p.title}`} /></label>}
            {p.status === 'listed' ? <button className="btn ghost small" onClick={() => void act(() => api(`/dev/products/${p.id}/delist`, { method: 'POST' }), 'Taken out of the store.')}>Delist</button> : <button className="btn small" onClick={() => void act(() => api(`/dev/products/${p.id}/list`, { method: 'POST' }), 'Listed in the store.')}>List in store</button>}</td></tr>))}</tbody></table>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/dev/studios/${studioId}/products`, { method: 'POST', body: { kind: f.kind, ...(f.kind === 'game' ? { gameSlug: f.gameSlug } : {}), title: f.title, description: f.description, pricing: f.pricing, priceMinor: Math.round(Number(f.price || 0) * 100), suggestedMinor: f.suggested ? Math.round(Number(f.suggested) * 100) : null, licence: f.licence } }), 'Item created. List it when you are ready.'); }}>
        <h4>Add an item</h4>
        <div className="row">
          <div className="field"><label htmlFor="sp-kind">Kind</label><select id="sp-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="game">One of your games</option><option value="asset-pack">Asset pack</option></select></div>
          {f.kind === 'game' && <div className="field"><label htmlFor="sp-game">Game</label><select id="sp-game" value={f.gameSlug} onChange={(e) => setF({ ...f, gameSlug: e.target.value })}><option value="">Choose…</option>{games.map((g) => <option key={g.id} value={g.slug}>{g.title}</option>)}</select></div>}
        </div>
        <div className="field"><label htmlFor="sp-title">Item title</label><input id="sp-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="field"><label htmlFor="sp-desc">Item description</label><textarea id="sp-desc" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        {f.kind === 'asset-pack' && <div className="field"><label htmlFor="sp-lic">What buyers may do with it</label><textarea id="sp-lic" value={f.licence} onChange={(e) => setF({ ...f, licence: e.target.value })} /></div>}
        <div className="row">
          <div className="field"><label htmlFor="sp-pricing">Pricing</label><select id="sp-pricing" value={f.pricing} onChange={(e) => setF({ ...f, pricing: e.target.value })}><option value="fixed">Fixed price</option><option value="pwyw">Pay what you want</option></select></div>
          <div className="field"><label htmlFor="sp-price">{f.pricing === 'pwyw' ? 'Minimum price' : 'Price'}</label><input id="sp-price" type="number" min={0} step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          {f.pricing === 'pwyw' && <div className="field"><label htmlFor="sp-sugg">Suggested price</label><input id="sp-sugg" type="number" min={0} step="0.01" value={f.suggested} onChange={(e) => setF({ ...f, suggested: e.target.value })} /></div>}
        </div>
        <button className="btn small" type="submit">Create item</button>
      </form>
      <h3>Sales and payouts</h3>
      {d.sales.length === 0 ? <p className="muted">No sales yet.</p> : d.sales.map((s) => <p key={s.currency} data-testid="store-sales">Sales {fmt(s.gross, s.currency)} · your share {fmt(s.creator, s.currency)} · ready to pay {fmt(s.available, s.currency)} · on hold {fmt(s.on_hold, s.currency)}</p>)}
      {d.payouts.length > 0 && <ul>{d.payouts.map((p) => <li key={p.id}>{p.period_end.slice(0, 10)}: {fmt(p.amount_minor, p.currency)} ({p.status === 'paid-test' ? 'paid, test' : p.status})</li>)}</ul>}
    </section>
  );
}
