-- Phase 6 batches A and B: developer accounts, studios, game submissions, build upload with automated checks,
-- certification, human review with reasons and appeals, versions with preview and rollback, staged launch,
-- private playtest keys. Uploaded builds are served only from the isolated games origin.

-- DEV-001: developer profiles with a custom address. Verified badges are given by staff only.
CREATE TABLE developers (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
  display_name text NOT NULL,
  bio text NOT NULL DEFAULT '',
  website text CHECK (website IS NULL OR website ~ '^https://'),
  verified_at timestamptz,
  verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  suspended_reason text,
  agreed_terms_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX developers_name_key ON developers(lower(display_name));

-- DEV-002: studios and team roles. Exactly one owner; ownership moves only to an existing admin member.
CREATE TABLE studios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
  name text NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX studios_name_key ON studios(lower(name));
CREATE TABLE studio_members (
  studio_id uuid NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'developer', 'viewer')),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (studio_id, user_id)
);
CREATE UNIQUE INDEX studio_one_owner ON studio_members(studio_id) WHERE role = 'owner';

-- A developer game links a studio to a catalogue row (created as a draft, published only by staff).
CREATE TABLE dev_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL REFERENCES studios(id),
  game_id uuid NOT NULL UNIQUE REFERENCES games(id),
  rights_statement text NOT NULL,
  ai_disclosure text NOT NULL CHECK (ai_disclosure IN ('none', 'assets', 'code', 'assets-and-code')),
  ai_notes text NOT NULL DEFAULT '',
  live_build_id uuid,
  previous_build_id uuid,
  rollout_build_id uuid,
  rollout_percent integer NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dev_builds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  version text NOT NULL CHECK (version ~ '^\d+\.\d+\.\d+$'),
  status text NOT NULL CHECK (status IN ('failed_checks', 'ready', 'in_review', 'approved', 'rejected', 'live', 'retired')),
  file_count integer NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  check_report jsonb NOT NULL,
  cert_report jsonb,
  release_notes text NOT NULL DEFAULT '',
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  rejection_reasons text[] NOT NULL DEFAULT '{}',
  review_notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dev_game_id, version)
);
CREATE INDEX dev_builds_status_idx ON dev_builds(status, submitted_at);
ALTER TABLE dev_games ADD CONSTRAINT dev_games_live_fk FOREIGN KEY (live_build_id) REFERENCES dev_builds(id);
ALTER TABLE dev_games ADD CONSTRAINT dev_games_prev_fk FOREIGN KEY (previous_build_id) REFERENCES dev_builds(id);
ALTER TABLE dev_games ADD CONSTRAINT dev_games_rollout_fk FOREIGN KEY (rollout_build_id) REFERENCES dev_builds(id);

-- DEV-005: appeals against a rejection, decided by a different staff member than the reviewer.
CREATE TABLE build_appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  build_id uuid NOT NULL UNIQUE REFERENCES dev_builds(id) ON DELETE CASCADE,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'overturned')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

-- DEV-011: private, expiring, revocable playtest keys (stored hashed).
CREATE TABLE dev_access_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  build_id uuid NOT NULL REFERENCES dev_builds(id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  uses integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Preview and playtest runs are tied to a build and never ranked or rewarded.
ALTER TABLE game_sessions ADD COLUMN build_id uuid REFERENCES dev_builds(id);
ALTER TABLE game_sessions ADD COLUMN preview boolean NOT NULL DEFAULT false;
-- Load telemetry per build, for staged-launch monitoring.
CREATE TABLE build_loads (
  build_id uuid NOT NULL REFERENCES dev_builds(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  ok integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  PRIMARY KEY (build_id, day)
);
