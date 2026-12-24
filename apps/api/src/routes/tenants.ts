import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, conflict, notFound, parse } from '../http';
import { activeTenants, clearTenantCache, type Tenant } from '../services/tenants';
import { screenText } from '../services/moderation';

const SLUG = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/);
const HOST = z.string().toLowerCase().regex(/^(?=.{3,100}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}(:\d{2,5})?$/, 'Use a host name like games.example.com');
const COLOUR = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a colour like #6a3df5');
const LOCALES = ['en', 'hi', 'gu', 'ar', 'es', 'fr', 'pt'] as const;
const REASON = z.string().trim().min(3).max(300);
const RESERVED_PAGES = new Set(['about', 'help', 'privacy', 'terms', 'cookies', 'copyright', 'accessibility', 'parents', 'guidelines', 'roadmap', 'status', 'security']);

const tenantBody = z.object({
  name: z.string().trim().min(2).max(60),
  hosts: z.array(HOST).max(5).default([]),
  status: z.enum(['draft', 'active', 'paused']).default('draft'),
  theme: z.object({ brand: COLOUR.optional(), accent: COLOUR.optional(), tagline: z.string().trim().max(120).optional() }).default({}),
  skin: z.object({ primary: COLOUR, accent: COLOUR, label: z.string().trim().min(1).max(24) }).nullable().default(null),
  defaultLocale: z.enum(LOCALES).default('en'),
  gameScope: z.enum(['all', 'list']).default('all'),
  games: z.array(z.string().regex(/^[a-z0-9-]{2,60}$/)).max(500).optional(),
  ads: z.boolean().default(false),
  profile: z.enum(['standard', 'school']).default('standard'),
  agreementRef: z.string().trim().min(3).max(120).nullable().default(null),
});

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string) {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const publicTenant = (t: Tenant) => ({ slug: t.slug, name: t.name, theme: t.theme, skin: t.skin, defaultLocale: t.default_locale, gameScope: t.game_scope, ads: t.ads, profile: t.profile });

/** Tenants (I18N-002, CMP-004) and CMS/SEO pages (ADM-013). Staff writes need a reason and are audited. */
export function tenantRoutes(db: pg.Pool) {
  const r = Router();

  r.get('/tenants/resolve', async (req, res) => {
    const host = String(req.query.host ?? '').toLowerCase().slice(0, 120);
    const t = (await activeTenants(db)).find((x) => x.hosts.includes(host));
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ tenant: t ? publicTenant(t) : null });
  });
  r.get('/tenants/:slug', async (req, res) => {
    const t = (await activeTenants(db)).find((x) => x.slug === req.params.slug);
    if (!t) throw notFound('Site');
    res.json(publicTenant(t));
  });

  r.get('/admin/tenants', async (req, res) => {
    requireRole(req, 'admin');
    const out = await db.query(`SELECT t.*, ARRAY(SELECT g.slug FROM tenant_games tg JOIN games g ON g.id=tg.game_id WHERE tg.tenant_id=t.id ORDER BY g.slug) AS games FROM tenants t ORDER BY t.name`);
    res.json({ items: out.rows });
  });
  const saveTenant = async (actorId: string, slug: string, b: z.infer<typeof tenantBody>, reason: string, create: boolean) => withTx(db, async (tx) => {
    // Buttons put white text on the brand colour: it must stay readable (WCAG AA, 4.5:1).
    if (b.theme.brand && contrast(b.theme.brand, '#ffffff') < 4.5) throw new ApiError(400, 'low_contrast', `White text on ${b.theme.brand} is hard to read (contrast ${contrast(b.theme.brand, '#ffffff').toFixed(1)}:1, needs 4.5:1). Pick a darker brand colour.`);
    if (b.profile === 'school' && b.ads) throw new ApiError(400, 'school_no_ads', 'School sites never show ads.');
    if (b.profile === 'school' && b.status === 'active' && !b.agreementRef) throw new ApiError(400, 'school_agreement', 'A school site goes live only at the school\'s request: add the agreement reference.');
    const others = await tx.query<{ hosts: string[] }>('SELECT hosts FROM tenants WHERE slug<>$1', [slug]);
    const taken = new Set(others.rows.flatMap((o) => o.hosts));
    for (const h of b.hosts) if (taken.has(h)) throw conflict(`${h} is already used by another site`);
    const before = (await tx.query<Tenant>('SELECT * FROM tenants WHERE slug=$1 FOR UPDATE', [slug])).rows[0];
    if (create && before) throw conflict('That site name is taken');
    if (!create && !before) throw notFound('Site');
    const row = (await tx.query<Tenant>(`INSERT INTO tenants(slug,name,hosts,status,theme,skin,default_locale,game_scope,ads,profile,agreement_ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (slug) DO UPDATE SET name=$2, hosts=$3, status=$4, theme=$5, skin=$6, default_locale=$7, game_scope=$8, ads=$9, profile=$10, agreement_ref=$11, updated_at=now() RETURNING *`,
      [slug, b.name, [...new Set(b.hosts)], b.status, b.theme, b.skin, b.defaultLocale, b.gameScope, b.ads, b.profile, b.agreementRef])).rows[0]!;
    if (b.games) {
      const ids = await tx.query<{ id: string; slug: string }>("SELECT id, slug FROM games WHERE slug = ANY($1) AND status='published'", [b.games]);
      const missing = b.games.filter((s) => !ids.rows.some((g) => g.slug === s));
      if (missing.length) throw new ApiError(400, 'unknown_games', `Not published: ${missing.slice(0, 5).join(', ')}`);
      await tx.query('DELETE FROM tenant_games WHERE tenant_id=$1', [row.id]);
      for (const g of ids.rows) await tx.query('INSERT INTO tenant_games(tenant_id,game_id) VALUES ($1,$2)', [row.id, g.id]);
    }
    if (row.game_scope === 'list' && row.status === 'active' && !(await tx.query('SELECT 1 FROM tenant_games WHERE tenant_id=$1 LIMIT 1', [row.id])).rowCount) {
      throw new ApiError(409, 'empty_list', 'A site that shows only its list needs at least one game before it goes live');
    }
    await tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actorId, create ? 'tenant.create' : 'tenant.update', `tenant:${slug}`, { before: before ?? null, after: { ...b }, reason }]);
    return row;
  });
  r.post('/admin/tenants', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const b = parse(tenantBody.extend({ slug: SLUG, reason: REASON }), req.body);
    const row = await saveTenant(actor.id, b.slug, b, b.reason, true);
    clearTenantCache();
    res.status(201).json(row);
  });
  r.put('/admin/tenants/:slug', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const slug = parse(SLUG, req.params.slug);
    const b = parse(tenantBody.extend({ reason: REASON }), req.body);
    const row = await saveTenant(actor.id, slug, b, b.reason, false);
    clearTenantCache();
    res.json(row);
  });

  // ---- CMS and SEO pages (ADM-013) ----
  r.get('/pages/:slug', async (req, res) => {
    const slug = parse(SLUG, req.params.slug);
    const locale = parse(z.enum(LOCALES).default('en'), req.query.locale);
    const out = await db.query(`SELECT slug, locale, title, meta_description, body, noindex, updated_at FROM cms_pages WHERE slug=$1 AND status='published' AND locale = ANY($2) ORDER BY (locale=$3) DESC LIMIT 1`, [slug, [locale, 'en'], locale]);
    if (!out.rowCount) throw notFound('Page');
    res.json(out.rows[0]);
  });
  r.get('/admin/pages', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    res.json({ items: (await db.query('SELECT id, slug, locale, title, meta_description, body, status, noindex, updated_at FROM cms_pages ORDER BY slug, locale')).rows });
  });
  r.put('/admin/pages/:slug', async (req, res) => {
    const actor = requireRole(req, 'admin', 'editor');
    const slug = parse(SLUG, req.params.slug);
    if (RESERVED_PAGES.has(slug)) throw new ApiError(409, 'reserved', 'That address is a built-in page');
    const b = parse(z.object({
      locale: z.enum(LOCALES).default('en'), title: z.string().trim().min(2).max(120), metaDescription: z.string().trim().max(160).default(''),
      body: z.string().trim().min(1).max(20_000), status: z.enum(['draft', 'published']).default('draft'), noindex: z.boolean().default(false), reason: REASON,
    }), req.body);
    const scan = screenText(`${b.title}\n${b.body}`, { under16: false });
    // Staff pages may hold links and contact details; strong language is still refused.
    if (scan.reasons.includes('strong language')) throw new ApiError(400, 'content', 'The page has language our filter blocks. Please reword it.');
    const row = await withTx(db, async (tx) => {
      const before = (await tx.query('SELECT title, status FROM cms_pages WHERE slug=$1 AND locale=$2', [slug, b.locale])).rows[0] ?? null;
      const out = (await tx.query(`INSERT INTO cms_pages(slug,locale,title,meta_description,body,status,noindex,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (slug, locale) DO UPDATE SET title=$3, meta_description=$4, body=$5, status=$6, noindex=$7, updated_by=$8, updated_at=now() RETURNING slug, locale, status`,
        [slug, b.locale, b.title, b.metaDescription, b.body, b.status, b.noindex, actor.id])).rows[0];
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'page.save',$2,$3)", [actor.id, `page:${slug}:${b.locale}`, { before, after: { title: b.title, status: b.status }, reason: b.reason }]);
      return out;
    });
    res.json(row);
  });
  r.delete('/admin/pages/:slug', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const slug = parse(SLUG, req.params.slug);
    const b = parse(z.object({ locale: z.enum(LOCALES).default('en'), reason: REASON }), req.body);
    const out = await db.query('DELETE FROM cms_pages WHERE slug=$1 AND locale=$2', [slug, b.locale]);
    if (!out.rowCount) throw notFound('Page');
    await db.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'page.delete',$2,$3)", [actor.id, `page:${slug}:${b.locale}`, { reason: b.reason }]);
    res.json({ ok: true });
  });

  return r;
}
