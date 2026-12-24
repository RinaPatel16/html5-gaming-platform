-- White-label tenants (I18N-002), branded reskins (CMP-004) and CMS/SEO pages (ADM-013).
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  hosts text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
  theme jsonb NOT NULL DEFAULT '{}',          -- { brand, accent, tagline }
  skin jsonb,                                 -- game reskin { primary, accent, label } (CMP-004)
  default_locale text NOT NULL DEFAULT 'en',
  game_scope text NOT NULL DEFAULT 'all' CHECK (game_scope IN ('all','list')),
  ads boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tenant_games (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, game_id)
);

CREATE TABLE cms_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  locale text NOT NULL DEFAULT 'en',
  title text NOT NULL,
  meta_description text NOT NULL DEFAULT '',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  noindex boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slug, locale)
);
