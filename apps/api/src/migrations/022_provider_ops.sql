-- Phase 5 batch A: provider operations (PRV-003..PRV-007) and automatic rights enforcement (LIC-002).

-- Sync history: every manual or scheduled run is recorded with what it found.
CREATE TABLE provider_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id text NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('manual','scheduled')),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  fetched int NOT NULL DEFAULT 0,
  created int NOT NULL DEFAULT 0,
  updated int NOT NULL DEFAULT 0,
  unchanged int NOT NULL DEFAULT 0,
  duplicates jsonb NOT NULL DEFAULT '[]',
  invalid jsonb NOT NULL DEFAULT '[]',
  error text
);
CREATE INDEX provider_sync_runs_idx ON provider_sync_runs(provider_id, started_at DESC);

-- Metadata versioning: a new version is stored only when imported metadata actually changes.
ALTER TABLE games ADD COLUMN metadata_hash text;
CREATE TABLE game_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  version int NOT NULL,
  snapshot jsonb NOT NULL,
  changed text[] NOT NULL DEFAULT '{}',
  source text NOT NULL CHECK (source IN ('provider-sync','admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, version)
);

-- Health checks (PRV-004): launch URL and thumbnail reachability, with automatic quarantine.
ALTER TABLE games ADD COLUMN quarantine_reason text;
ALTER TABLE games ADD COLUMN quarantined_at timestamptz;
ALTER TABLE games ADD COLUMN status_before_quarantine text;
CREATE TABLE game_health_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  launch_ok boolean NOT NULL,
  launch_status int,
  thumb_ok boolean NOT NULL,
  thumb_status int,
  detail text
);
CREATE INDEX game_health_checks_idx ON game_health_checks(game_id, checked_at DESC);
CREATE TABLE provider_health (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id text NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  detail text
);

-- Provider-controlled ads (PRV-007): the provider's own embed shows ads, so we label it and never add ours on top.
ALTER TABLE games ADD COLUMN provider_ads boolean NOT NULL DEFAULT false;

-- Rights tracking per title (PRV-005, LIC-002).
ALTER TABLE licences ADD COLUMN title text;
ALTER TABLE licences ADD COLUMN blocked_territories text[] NOT NULL DEFAULT '{}';
ALTER TABLE licences ADD COLUMN starts_at date;
ALTER TABLE licences ADD COLUMN contract_ref text;
ALTER TABLE licences ADD COLUMN notes text;
ALTER TABLE licences ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE licences ADD CONSTRAINT licences_territories_codes CHECK (territories <@ ARRAY['WORLD'] OR NOT ('WORLD' = ANY(territories)));

/**
 * True when the licence lets us show the game now to a viewer in `country` (ISO 3166 alpha-2, or NULL when unknown).
 * No licence = not allowed (every game has one; originals have a WORLD licence). Unknown country = WORLD licences only.
 */
CREATE FUNCTION rights_ok(lic uuid, country text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT (l.expires_at IS NULL OR l.expires_at >= CURRENT_DATE)
       AND (l.starts_at IS NULL OR l.starts_at <= CURRENT_DATE)
       AND ('WORLD' = ANY(l.territories) OR (country IS NOT NULL AND country = ANY(l.territories)))
       AND (country IS NULL OR NOT (country = ANY(l.blocked_territories)))
    FROM licences l WHERE l.id = lic), false)
$$;
