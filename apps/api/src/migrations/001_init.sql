-- 001_init: core schema for the first functional slice.
-- Privacy classes noted per table: [P]=personal data, [A]=account-linked activity, [C]=catalogue/public, [O]=operational.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- array_to_string is only STABLE; this wrapper is safe for text[] and allows a generated search column.
CREATE FUNCTION immutable_tags(text[]) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT array_to_string($1, ' ') $$;

-- [P] Users. Guests are real rows (kind='guest') so guest progress is persisted and mergeable.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('guest','player')),
  email citext UNIQUE,
  username citext UNIQUE CHECK (username IS NULL OR username ~ '^[A-Za-z0-9_]{3,20}$'),
  display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 40),
  password_hash text,
  role text NOT NULL DEFAULT 'player' CHECK (role IN ('player','editor','admin')),
  xp integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
  country text,
  locale text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (kind = 'guest' OR (email IS NOT NULL AND username IS NOT NULL AND password_hash IS NOT NULL))
);

-- [O] Sessions: tokens reference a row so logout / logout-all revoke immediately.
CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text
);
CREATE INDEX user_sessions_user_idx ON user_sessions(user_id);

-- [C] Catalogue
CREATE TABLE categories (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort integer NOT NULL DEFAULT 100
);

CREATE TABLE licences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL,
  source text NOT NULL,              -- original | provider | open-source | developer
  commercial_use boolean NOT NULL,
  redistribution boolean NOT NULL,
  modification boolean NOT NULL,
  ads_allowed boolean NOT NULL,
  offline_cache boolean NOT NULL,
  territories text[] NOT NULL DEFAULT '{WORLD}',
  exclusive boolean NOT NULL DEFAULT false,
  expires_at date,
  provenance text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL,
  short_description text NOT NULL,
  description text NOT NULL,
  how_to_play text NOT NULL,
  controls jsonb NOT NULL DEFAULT '{}',
  developer text NOT NULL,
  release_date date NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','hidden','quarantined')),
  source text NOT NULL CHECK (source IN ('original','provider','developer')),
  entry_path text NOT NULL,          -- path on the isolated games origin
  thumbnail_path text NOT NULL,
  orientation text NOT NULL CHECK (orientation IN ('portrait','landscape','any')),
  devices text[] NOT NULL,           -- desktop, mobile, tablet
  inputs text[] NOT NULL,            -- keyboard, touch, mouse, gamepad
  session_minutes integer NOT NULL CHECK (session_minutes BETWEEN 1 AND 240),
  difficulty text NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
  age_rating text NOT NULL DEFAULT 'all',
  moods text[] NOT NULL DEFAULT '{}',
  accessibility text[] NOT NULL DEFAULT '{}',
  tags text[] NOT NULL DEFAULT '{}',
  capabilities text[] NOT NULL DEFAULT '{}',
  verification text NOT NULL CHECK (verification IN ('replay','plausibility','none')),
  min_duration_ms integer NOT NULL DEFAULT 1000,
  size_kb integer NOT NULL,
  series text,
  featured boolean NOT NULL DEFAULT false,
  licence_id uuid REFERENCES licences(id),
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('english', coalesce(short_description,'')), 'B') ||
    setweight(to_tsvector('simple', immutable_tags(tags)), 'B') ||
    setweight(to_tsvector('english', coalesce(description,'')), 'C')
  ) STORED
);
CREATE INDEX games_search_idx ON games USING gin(search);
CREATE INDEX games_title_trgm_idx ON games USING gin(title gin_trgm_ops);
CREATE INDEX games_status_idx ON games(status, release_date DESC);

CREATE TABLE game_categories (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  category_slug text NOT NULL REFERENCES categories(slug) ON DELETE CASCADE,
  PRIMARY KEY (game_id, category_slug)
);
CREATE INDEX game_categories_cat_idx ON game_categories(category_slug);

-- [A] Play sessions double as the score record. Browser-reported scores are untrusted
-- until verified (replay) or plausibility-checked.
CREATE TABLE game_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id),
  mode text NOT NULL CHECK (mode IN ('ranked','daily','practice')),
  seed bigint NOT NULL,
  daily_date date,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started','finished','rejected')),
  score integer CHECK (score >= 0),
  duration_ms integer,
  integrity text CHECK (integrity IN ('verified','plausible','unverified')),
  assisted boolean NOT NULL DEFAULT false,
  rejection_reason text,
  replay jsonb,
  stats jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX game_sessions_board_idx ON game_sessions(game_id, status, mode, finished_at DESC, score DESC);
CREATE INDEX game_sessions_user_idx ON game_sessions(user_id, game_id, finished_at DESC);
-- One ranked daily attempt per player per game per day.
CREATE UNIQUE INDEX game_sessions_daily_once ON game_sessions(user_id, game_id, daily_date) WHERE mode = 'daily';

CREATE TABLE favourites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE recent_plays (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  last_played_at timestamptz NOT NULL DEFAULT now(),
  plays integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE saves (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE achievements (
  id text PRIMARY KEY,
  game_id uuid REFERENCES games(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL,
  xp integer NOT NULL DEFAULT 0 CHECK (xp BETWEEN 0 AND 500)
);

CREATE TABLE user_achievements (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id text NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  session_id uuid REFERENCES game_sessions(id) ON DELETE SET NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, achievement_id)
);

-- Auditable, idempotent reward ledger. XP on users is a cache of SUM(amount) for kind='xp'.
CREATE TABLE reward_ledger (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('xp')),
  amount integer NOT NULL,
  reason text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reward_ledger_user_idx ON reward_ledger(user_id, created_at DESC);

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('broken','performance','controls','content','copyright','other')),
  message text NOT NULL CHECK (char_length(message) <= 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','triaged','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE homepage_sections (
  key text PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('featured','new','popular','category','daily','continue','time','mood','originals')),
  config jsonb NOT NULL DEFAULT '{}',
  sort integer NOT NULL DEFAULT 100,
  visible boolean NOT NULL DEFAULT true
);

CREATE TABLE feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  description text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
