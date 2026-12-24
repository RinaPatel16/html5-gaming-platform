'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';
import { LOCALES } from '@/lib/i18n';

interface TenantRow { slug: string; name: string; hosts: string[]; status: string; theme: { brand?: string; accent?: string; tagline?: string }; skin: { primary: string; accent: string; label: string } | null; default_locale: string; game_scope: 'all' | 'list'; games: string[]; profile?: string; agreement_ref?: string | null }
interface PageRow { slug: string; locale: string; title: string; meta_description: string; body: string; status: string; noindex: boolean }

const blankTenant = { slug: '', name: '', hosts: '', status: 'draft', brand: '#5b2ee6', accent: '#ffc83d', tagline: '', skinOn: false, skinPrimary: '#ff6a00', skinAccent: '#00a3ff', skinLabel: '', defaultLocale: 'en', gameScope: 'all', games: '', profile: 'standard', agreementRef: '', reason: '' };

/** White-label sites and game reskins (I18N-002, CMP-004) and CMS/SEO pages (ADM-013). Every save needs a reason. */
export function AdminSites() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [pages, setPages] = useState<PageRow[]>([]);
  const [t, setT] = useState(blankTenant);
  const [editing, setEditing] = useState<string | null>(null);
  const [pg, setPg] = useState({ slug: '', locale: 'en', title: '', metaDescription: '', body: '', status: 'draft', noindex: false, reason: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [secret, setSecret] = useState<{ slug: string; value: string } | null>(null);
  const load = useCallback(async () => {
    setTenants((await api<{ items: TenantRow[] }>('/admin/tenants')).items);
    setPages((await api<{ items: PageRow[] }>('/admin/pages')).items);
  }, []);
  useEffect(() => { void load().catch(() => undefined); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } };
  const saveTenant = () => run(() => {
    const body = { name: t.name, hosts: t.hosts.split(/[\s,]+/).filter(Boolean), status: t.status, theme: { brand: t.brand, accent: t.accent, ...(t.tagline ? { tagline: t.tagline } : {}) },
      skin: t.skinOn ? { primary: t.skinPrimary, accent: t.skinAccent, label: t.skinLabel } : null, defaultLocale: t.defaultLocale, gameScope: t.gameScope, profile: t.profile, agreementRef: t.agreementRef.trim() || null,
      games: t.games.split(/[\s,]+/).filter(Boolean), reason: t.reason };
    return editing ? api(`/admin/tenants/${editing}`, { method: 'PUT', body }) : api('/admin/tenants', { method: 'POST', body: { ...body, slug: t.slug } });
  }, 'Site saved.');
  const edit = (x: TenantRow) => { setEditing(x.slug); setT({ ...blankTenant, slug: x.slug, name: x.name, hosts: x.hosts.join(' '), status: x.status, brand: x.theme.brand ?? blankTenant.brand, accent: x.theme.accent ?? blankTenant.accent, tagline: x.theme.tagline ?? '', skinOn: !!x.skin, skinPrimary: x.skin?.primary ?? blankTenant.skinPrimary, skinAccent: x.skin?.accent ?? blankTenant.skinAccent, skinLabel: x.skin?.label ?? '', defaultLocale: x.default_locale, gameScope: x.game_scope, games: x.games.join(' '), profile: x.profile ?? 'standard', agreementRef: x.agreement_ref ?? '' }); };
  return (
    <section className="card stack" data-testid="admin-sites">
      <h2>White-label sites and pages</h2>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <table className="table"><thead><tr><th>Site</th><th>Hosts</th><th>Status</th><th>Games</th><th /></tr></thead>
        <tbody>{tenants.map((x) => <tr key={x.slug}><td>{x.name}</td><td>{x.hosts.join(', ')}</td><td>{x.status}</td><td>{x.game_scope === 'all' ? 'All' : `${x.games.length} listed`}</td><td><button className="btn ghost small" onClick={() => edit(x)}>Edit {x.name}</button><button className="btn ghost small" onClick={() => { const reason = t.reason.trim(); void run(async () => setSecret({ slug: x.slug, value: (await api<{ secret: string }>(`/admin/tenants/${x.slug}/sso-secret`, { method: 'POST', body: { reason } })).secret }), 'New partner sign-in secret made. Copy it now: it is shown once.'); }}>New sign-in secret for {x.name}</button></td></tr>)}</tbody></table>
        {secret && <p className="notice" data-testid="sso-secret">Partner sign-in secret for {secret.slug}: <code>{secret.value}</code>. The partner signs a short-lived token with it (see the publisher docs). It uses the reason typed in the site form below.</p>}
      <form className="stack" aria-label="Site settings" onSubmit={(e) => { e.preventDefault(); void saveTenant(); }}>
        <h3>{editing ? `Edit ${t.name}` : 'New site'}</h3>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {!editing && <label>Short name <input required pattern="[a-z0-9-]{2,40}" value={t.slug} onChange={(e) => setT({ ...t, slug: e.target.value })} /></label>}
          <label>Site name <input required value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></label>
          <label>Hosts <input value={t.hosts} onChange={(e) => setT({ ...t, hosts: e.target.value })} placeholder="games.partner.com" /></label>
          <label>Status <select value={t.status} onChange={(e) => setT({ ...t, status: e.target.value })}><option value="draft">Draft</option><option value="active">Live</option><option value="paused">Paused</option></select></label>
          <label>Brand colour <input type="color" value={t.brand} onChange={(e) => setT({ ...t, brand: e.target.value })} /></label>
          <label>Accent colour <input type="color" value={t.accent} onChange={(e) => setT({ ...t, accent: e.target.value })} /></label>
          <label>Tagline <input maxLength={120} value={t.tagline} onChange={(e) => setT({ ...t, tagline: e.target.value })} /></label>
          <label>Language <select value={t.defaultLocale} onChange={(e) => setT({ ...t, defaultLocale: e.target.value })}>{LOCALES.map((l) => <option key={l}>{l}</option>)}</select></label>
          <label>Games <select value={t.gameScope} onChange={(e) => setT({ ...t, gameScope: e.target.value })}><option value="all">All games</option><option value="list">Only listed games</option></select></label>
          <label>Kind of site <select value={t.profile} onChange={(e) => setT({ ...t, profile: e.target.value })}><option value="standard">Standard</option><option value="school">School (all-ages games, no chat, community, shopping or ads)</option></select></label>
          {t.profile === 'school' && <label>School agreement reference (needed to go live) <input value={t.agreementRef} onChange={(e) => setT({ ...t, agreementRef: e.target.value })} /></label>}
          {t.gameScope === 'list' && <label>Listed games <input value={t.games} onChange={(e) => setT({ ...t, games: e.target.value })} placeholder="glowworm pair-bloom" /></label>}
        </div>
        <fieldset className="row" style={{ flexWrap: 'wrap' }}><legend>Game reskin (colours and a label in supported games; rules never change)</legend>
          <label><input type="checkbox" checked={t.skinOn} onChange={(e) => setT({ ...t, skinOn: e.target.checked })} /> Use a reskin</label>
          {t.skinOn && <><label>Main colour <input type="color" value={t.skinPrimary} onChange={(e) => setT({ ...t, skinPrimary: e.target.value })} /></label><label>Glow colour <input type="color" value={t.skinAccent} onChange={(e) => setT({ ...t, skinAccent: e.target.value })} /></label><label>Label <input required maxLength={24} value={t.skinLabel} onChange={(e) => setT({ ...t, skinLabel: e.target.value })} /></label></>}
        </fieldset>
        <label>Reason (audit log) <input required minLength={3} value={t.reason} onChange={(e) => setT({ ...t, reason: e.target.value })} /></label>
        <div className="row"><button className="btn small">Save site</button>{editing && <button type="button" className="btn ghost small" onClick={() => { setEditing(null); setT(blankTenant); }}>New site instead</button>}</div>
      </form>

      <h3>Pages</h3>
      <ul className="small">{pages.map((p) => <li key={`${p.slug}-${p.locale}`}><a href={`/info/${p.slug}`}>/info/{p.slug}</a> ({p.locale}, {p.status}{p.noindex ? ', hidden from search' : ''}) <button className="btn ghost small" onClick={() => setPg({ slug: p.slug, locale: p.locale, title: p.title, metaDescription: p.meta_description, body: p.body, status: p.status, noindex: p.noindex, reason: '' })}>Edit {p.title}</button></li>)}</ul>
      <form className="stack" aria-label="Page editor" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/admin/pages/${pg.slug}`, { method: 'PUT', body: pg }), 'Page saved.'); }}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label>Address /info/ <input required pattern="[a-z0-9-]{1,40}" value={pg.slug} onChange={(e) => setPg({ ...pg, slug: e.target.value })} /></label>
          <label>Page language <select value={pg.locale} onChange={(e) => setPg({ ...pg, locale: e.target.value })}>{LOCALES.map((l) => <option key={l}>{l}</option>)}</select></label>
          <label>Page title <input required value={pg.title} onChange={(e) => setPg({ ...pg, title: e.target.value })} /></label>
          <label>Search description <input maxLength={160} value={pg.metaDescription} onChange={(e) => setPg({ ...pg, metaDescription: e.target.value })} /></label>
          <label>Visibility <select value={pg.status} onChange={(e) => setPg({ ...pg, status: e.target.value })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
          <label><input type="checkbox" checked={pg.noindex} onChange={(e) => setPg({ ...pg, noindex: e.target.checked })} /> Hide from search engines</label>
        </div>
        <label>Page text (blank line = new paragraph, &quot;## &quot; = heading, &quot;- &quot; = list) <textarea required rows={6} value={pg.body} onChange={(e) => setPg({ ...pg, body: e.target.value })} /></label>
        <label>Reason (audit log) <input required minLength={3} value={pg.reason} onChange={(e) => setPg({ ...pg, reason: e.target.value })} /></label>
        <button className="btn small">Save page</button>
      </form>
    </section>
  );
}
