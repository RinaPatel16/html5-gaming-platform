'use client';
/**
 * Publisher portal (MKT-006..010, FND-017): sign-up, secret API keys (sandbox at once, live after verification),
 * sites allowed to embed, game selection with embed code and QR launch codes, signed webhooks and daily counts.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { api, ApiError, getMe } from '@/lib/client-api';
import { SITE_URL } from '@/lib/config';

interface Key { id: string; name: string; prefix: string; environment: 'live' | 'sandbox'; scopes: string[]; rate_per_min: number; created_at: string; last_used_at: string | null; revoked_at: string | null }
interface Hook { id: string; url: string; events: string[]; active: boolean; failures: number }
interface Me {
  open: boolean; termsVersion: string; limits: Record<string, number>; scopes: string[]; events: string[];
  publisher: { id: string; slug: string; name: string; website: string; description: string; status: 'pending' | 'verified' | 'suspended'; statusReason: string | null } | null;
  keys?: Key[]; domains?: string[]; games?: { slug: string; title: string }[]; webhooks?: Hook[];
}
interface Delivery { id: string; event: string; status: string; attempts: number; last_status: number | null; last_error: string | null; created_at: string }
const STATUS = { pending: 'Waiting for verification (sandbox only)', verified: 'Verified', suspended: 'Suspended' } as const;

export function PublisherPortal() {
  const [state, setState] = useState<'loading' | 'signed-out' | 'ready'>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const u = await getMe();
    if (!u || u.kind !== 'player') { setState('signed-out'); return; }
    setMe(await api<Me>('/publishers/me')); setState('ready');
  }, []);
  useEffect(() => { void load().catch(() => setState('signed-out')); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : (e as Error).message }); }
  };
  return (
    <div className="stack">
      <h1>Publisher portal</h1>
      <p className="muted">Offer Joyloop games on your own site or app: pick games whose rights allow it, embed them, or use the partner API. <Link href="/publishers/docs">Read the integration guide</Link>.</p>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {state === 'loading' && <p className="muted">Loading…</p>}
      {state === 'signed-out' && <p>Publishers need a full account. <Link href="/login?next=/publishers">Sign in</Link> or <Link href="/register">create an account</Link> first.</p>}
      {state === 'ready' && me && !me.open && <p className="muted">The publisher portal is not open yet. Check back soon.</p>}
      {state === 'ready' && me?.open && !me.publisher && <Register terms={me.termsVersion} run={run} />}
      {state === 'ready' && me?.open && me.publisher && <Dashboard me={me} run={run} />}
    </div>
  );
}

function Register({ terms, run }: { terms: string; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [f, setF] = useState({ name: '', slug: '', website: 'https://', description: '', acceptTerms: false });
  return (
    <form className="card stack" aria-labelledby="preg-h" onSubmit={(e) => { e.preventDefault(); void run(() => api('/publishers/register', { method: 'POST', body: f }), 'Your publisher account is set up. Try everything with a sandbox key while we verify it.'); }}>
      <h2 id="preg-h">Become a publisher</h2>
      <p className="small muted">For businesses and site owners aged 18 or over. We check every publisher before live keys work.</p>
      <div className="field"><label htmlFor="preg-name">Business or site name</label><input id="preg-name" required minLength={2} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="preg-slug">Short name (used in embed addresses)</label><input id="preg-slug" required pattern="[a-z0-9-]{3,40}" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></div>
      <div className="field"><label htmlFor="preg-web">Website</label><input id="preg-web" type="url" required value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></div>
      <div className="field"><label htmlFor="preg-desc">Where will you show the games? (optional)</label><textarea id="preg-desc" maxLength={600} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
      <label className="row"><input type="checkbox" checked={f.acceptTerms} onChange={(e) => setF({ ...f, acceptTerms: e.target.checked })} /> I agree to the publisher terms ({terms}, draft pending legal review).</label>
      <button className="btn" disabled={!f.acceptTerms}>Create publisher account</button>
    </form>
  );
}

function Dashboard({ me, run }: { me: Me; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const p = me.publisher!;
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [keyForm, setKeyForm] = useState({ name: '', environment: 'sandbox' as 'sandbox' | 'live', scopes: ['catalogue:read'] });
  const [domains, setDomains] = useState((me.domains ?? []).join('\n'));
  const [catalogue, setCatalogue] = useState<{ slug: string; title: string }[]>([]);
  const [hook, setHook] = useState({ url: '', events: ['game.updated', 'game.removed'] });
  const [deliveries, setDeliveries] = useState<Record<string, Delivery[]>>({});
  const [stats, setStats] = useState<{ slug: string; kind: string; n: number }[]>([]);
  const [qr, setQr] = useState<{ slug: string; svg: string } | null>(null);
  useEffect(() => {
    void api<{ items: { slug: string; title: string }[] }>('/publishers/catalogue').then((c) => setCatalogue(c.items)).catch(() => undefined);
    void api<{ rows: { slug: string; kind: string; n: number }[] }>('/publishers/me/analytics').then((a) => setStats(a.rows)).catch(() => undefined);
  }, []);
  const picked = new Set((me.games ?? []).map((g) => g.slug));
  const showQr = async (slug: string) => setQr({ slug, svg: await QRCode.toString(`${SITE_URL}/launch/${p.slug}/${slug}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
  return (
    <>
      <section className="card stack" data-testid="publisher-status">
        <h2>{p.name}</h2>
        <p><strong>Status:</strong> {STATUS[p.status]}{p.statusReason ? ` (${p.statusReason})` : ''}</p>
        {p.status === 'pending' && <p className="small muted">Until we verify you: sandbox keys only, up to {me.limits.sandboxGames} games, and embeds only work on http://localhost.</p>}
      </section>

      <section className="card stack" aria-labelledby="keys-h">
        <h2 id="keys-h">API keys</h2>
        <p className="small muted">Keys are secret. Use them only from your server, never in a web page or app. We show a new key once.</p>
        {newKey && <div className="notice" role="status"><p>Your new key (copy it now, it will not be shown again):</p><code data-testid="new-key" style={{ wordBreak: 'break-all' }}>{newKey}</code></div>}
        <table className="table"><thead><tr><th>Name</th><th>Type</th><th>Scopes</th><th>Per minute</th><th>Last used</th><th /></tr></thead>
          <tbody>{(me.keys ?? []).map((k) => <tr key={k.id}><td>{k.name} <span className="small muted">jl_{k.environment}_{k.prefix}_…</span></td><td>{k.environment}</td><td>{k.scopes.join(', ')}</td><td>{k.rate_per_min}</td><td>{k.revoked_at ? 'Revoked' : k.last_used_at ? new Date(k.last_used_at).toLocaleString() : 'Never'}</td>
            <td>{!k.revoked_at && <button className="btn ghost small" onClick={() => void run(() => api(`/publishers/me/keys/${k.id}`, { method: 'DELETE' }), 'Key revoked.')}>Revoke</button>}</td></tr>)}</tbody></table>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => { const k = await api<{ key: string }>('/publishers/me/keys', { method: 'POST', body: keyForm }); setNewKey(k.key); }, 'Key created.'); }}>
          <label>Name <input required maxLength={40} value={keyForm.name} onChange={(e) => setKeyForm({ ...keyForm, name: e.target.value })} /></label>
          <label>Type <select value={keyForm.environment} onChange={(e) => setKeyForm({ ...keyForm, environment: e.target.value as 'sandbox' | 'live' })}><option value="sandbox">Sandbox</option><option value="live" disabled={p.status !== 'verified'}>Live</option></select></label>
          {me.scopes.map((s) => <label key={s}><input type="checkbox" checked={keyForm.scopes.includes(s)} onChange={(e) => setKeyForm({ ...keyForm, scopes: e.target.checked ? [...keyForm.scopes, s] : keyForm.scopes.filter((x) => x !== s) })} /> {s}</label>)}
          <button className="btn small">Create key</button>
        </form>
      </section>

      <section className="card stack" aria-labelledby="dom-h">
        <h2 id="dom-h">Sites allowed to embed</h2>
        <p className="small muted">One site address per line, like https://games.example.com (no path). http://localhost:port works for testing.</p>
        <label htmlFor="dom-list" className="sr-only">Allowed sites</label>
        <textarea id="dom-list" rows={4} value={domains} onChange={(e) => setDomains(e.target.value)} />
        <button className="btn small" onClick={() => void run(() => api('/publishers/me/domains', { method: 'PUT', body: { origins: domains.split('\n').map((d) => d.trim()).filter(Boolean) } }), 'Allowed sites saved.')}>Save sites</button>
      </section>

      <section className="card stack" aria-labelledby="games-h">
        <h2 id="games-h">Your games</h2>
        <p className="small muted">Only games whose rights allow distribution are listed. Embed one game, or your whole list at <code>{SITE_URL}/embed/{p.slug}</code>.</p>
        <table className="table"><thead><tr><th>Game</th><th>Offered</th><th>Embed code</th><th /></tr></thead>
          <tbody>{catalogue.map((g) => <tr key={g.slug}><td>{g.title}</td><td>{picked.has(g.slug) ? 'Yes' : 'No'}</td>
            <td>{picked.has(g.slug) && <code className="small" style={{ wordBreak: 'break-all' }}>{`<iframe src="${SITE_URL}/embed/${p.slug}/${g.slug}" width="800" height="600" allow="fullscreen; gamepad; autoplay" title="${g.title}"></iframe>`}</code>}</td>
            <td className="row">{picked.has(g.slug)
              ? <><button className="btn ghost small" onClick={() => void run(() => api(`/publishers/me/games/${g.slug}`, { method: 'DELETE' }), `${g.title} removed.`)}>Remove</button><button className="btn ghost small" onClick={() => void showQr(g.slug)}>QR code</button></>
              : <button className="btn ghost small" onClick={() => void run(() => api(`/publishers/me/games/${g.slug}`, { method: 'PUT' }), `${g.title} added.`)}>Offer {g.title}</button>}</td></tr>)}</tbody></table>
        {qr && <div className="stack" style={{ maxWidth: 220 }}><div role="img" aria-label={`QR code that opens ${qr.slug}`} style={{ background: '#fff', padding: 6, borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: qr.svg }} /><span className="small muted">Opens {SITE_URL}/launch/{p.slug}/{qr.slug}</span></div>}
      </section>

      <section className="card stack" aria-labelledby="hooks-h">
        <h2 id="hooks-h">Webhooks</h2>
        <p className="small muted">We POST signed JSON when a game you offer changes or is removed, or a new game is added. Check the Joyloop-Signature header with your secret (see the guide).</p>
        {newSecret && <div className="notice" role="status"><p>Signing secret (shown once):</p><code style={{ wordBreak: 'break-all' }}>{newSecret}</code></div>}
        {(me.webhooks ?? []).map((w) => (
          <div key={w.id} className="stack">
            <div className="row"><code>{w.url}</code><span className="small">{w.events.join(', ')}</span><span className="small muted">{w.active ? 'Active' : 'Paused after failures'}</span>
              <button className="btn ghost small" onClick={() => void run(() => api(`/publishers/me/webhooks/${w.id}/test`, { method: 'POST' }), 'Test event queued. It is sent within 15 seconds.')}>Send test</button>
              <button className="btn ghost small" onClick={() => void api<{ items: Delivery[] }>(`/publishers/me/webhooks/${w.id}/deliveries`).then((d) => setDeliveries({ ...deliveries, [w.id]: d.items }))}>Deliveries</button>
              <button className="btn ghost small" onClick={() => void run(() => api(`/publishers/me/webhooks/${w.id}`, { method: 'DELETE' }), 'Webhook deleted.')}>Delete</button></div>
            {deliveries[w.id] && <ul className="small">{deliveries[w.id]!.map((d) => <li key={d.id}>{d.event}: {d.status} after {d.attempts} tries{d.last_status ? ` (answered ${d.last_status})` : ''}{d.last_error ? `, ${d.last_error}` : ''}</li>)}</ul>}
          </div>
        ))}
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => { const w = await api<{ secret: string }>('/publishers/me/webhooks', { method: 'POST', body: hook }); setNewSecret(w.secret); }, 'Webhook added.'); }}>
          <label>Address <input type="url" required value={hook.url} onChange={(e) => setHook({ ...hook, url: e.target.value })} placeholder="https://example.com/joyloop-hook" /></label>
          {me.events.map((ev) => <label key={ev}><input type="checkbox" checked={hook.events.includes(ev)} onChange={(e) => setHook({ ...hook, events: e.target.checked ? [...hook.events, ev] : hook.events.filter((x) => x !== ev) })} /> {ev}</label>)}
          <button className="btn small">Add webhook</button>
        </form>
      </section>

      <section className="card stack" aria-labelledby="pstats-h">
        <h2 id="pstats-h">Last 30 days</h2>
        <p className="small muted">Counted by our embed pages and QR links, with no player details. Not verified.</p>
        {stats.length === 0 ? <p className="muted">Nothing counted yet.</p> : (
          <table className="table"><thead><tr><th>Game</th><th>What</th><th>Count</th></tr></thead>
            <tbody>{stats.map((s) => <tr key={`${s.slug}-${s.kind}`}><td>{s.slug}</td><td>{{ embed_load: 'Embed loads', play_start: 'Games started', launch: 'QR launches' }[s.kind] ?? s.kind}</td><td>{s.n}</td></tr>)}</tbody></table>
        )}
      </section>
    </>
  );
}
