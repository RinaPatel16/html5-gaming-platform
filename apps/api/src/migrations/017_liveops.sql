-- Live ops (Phase 4 batch C): cosmetics, seasons, the events engine and calendar, community goals, tournaments,
-- broadcasts and versioned cross-game ranking rules. Everything is earned by playing: nothing is sold and nothing is random.

ALTER TABLE reward_ledger DROP CONSTRAINT IF EXISTS reward_ledger_kind_check;
ALTER TABLE reward_ledger ADD CONSTRAINT reward_ledger_kind_check CHECK (kind IN ('xp', 'season', 'item'));

-- USR-016: cosmetic items. Earned only (level, season tier, event, tournament); never purchasable, never random.
CREATE TABLE cosmetic_items (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  kind text NOT NULL CHECK (kind IN ('frame', 'title', 'badge')),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  source text NOT NULL CHECK (source IN ('starter', 'level', 'season', 'event', 'tournament')),
  unlock_level integer CHECK (unlock_level IS NULL OR unlock_level BETWEEN 1 AND 200),
  style text NOT NULL DEFAULT ''
);
CREATE TABLE user_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id text NOT NULL REFERENCES cosmetic_items(id),
  source_ref text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
ALTER TABLE users ADD COLUMN equipped_frame text REFERENCES cosmetic_items(id);
ALTER TABLE users ADD COLUMN equipped_title text REFERENCES cosmetic_items(id);

-- GAM-011 / TRN-009 / DIS-023: seasons with a free reward track and seasonal challenges.
CREATE TABLE seasons (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  title text NOT NULL,
  theme text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  tiers jsonb NOT NULL,
  challenges jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_points (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id text NOT NULL REFERENCES seasons(id),
  points integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, season_id)
);
CREATE TABLE season_claims (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id text NOT NULL REFERENCES seasons(id),
  kind text NOT NULL CHECK (kind IN ('tier', 'challenge')),
  ref text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, season_id, kind, ref)
);

-- OPS-004 / DIS-018 / TRN-006 / SOC-020: one events engine and calendar.
CREATE TABLE live_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  kind text NOT NULL CHECK (kind IN ('festival', 'community-goal', 'hosted')),
  game_id uuid REFERENCES games(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  published boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}',
  reward_item text REFERENCES cosmetic_items(id),
  host_state jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX live_events_time_idx ON live_events(starts_at, ends_at) WHERE deleted_at IS NULL;

-- TRN-004: single-elimination score-attack tournaments with non-cash rewards.
CREATE TABLE tournaments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  game_id uuid NOT NULL REFERENCES games(id),
  variant text NOT NULL,
  capacity integer NOT NULL CHECK (capacity IN (4, 8, 16, 32, 64)),
  registration_opens timestamptz NOT NULL,
  starts_at timestamptz NOT NULL CHECK (starts_at > registration_opens),
  round_hours integer NOT NULL CHECK (round_hours BETWEEN 1 AND 168),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'running', 'finished', 'cancelled')),
  reward_item text REFERENCES cosmetic_items(id),
  rounds integer,
  champion uuid REFERENCES users(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TABLE tournament_entries (
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seed integer,
  registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tournament_id, user_id)
);
CREATE TABLE tournament_matches (
  id bigserial PRIMARY KEY,
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round integer NOT NULL,
  slot integer NOT NULL,
  a uuid REFERENCES users(id),
  b uuid REFERENCES users(id),
  a_score integer,
  b_score integer,
  winner uuid REFERENCES users(id),
  decided_by text CHECK (decided_by IN ('scores', 'walkover', 'bye', 'admin')),
  decided_at timestamptz,
  UNIQUE (tournament_id, round, slot)
);
CREATE TABLE tournament_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id bigint NOT NULL REFERENCES tournament_matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'rejected')),
  resolution text,
  resolved_by uuid REFERENCES users(id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id)
);

-- ADM-010: notification broadcasts, recorded and audited.
CREATE TABLE broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  audience text NOT NULL CHECK (audience IN ('everyone', 'players', 'guests')),
  recipients integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- SCR-008: versioned rules for cross-game rankings. A rule version is never edited once published; add a new one.
CREATE TABLE ranking_rules (
  version text PRIMARY KEY,
  description text NOT NULL,
  config jsonb NOT NULL,
  active_from timestamptz NOT NULL
);

-- SOC-020: players can say they'll attend a hosted event and get a notice when the host goes live.
CREATE TABLE event_rsvps (
  event_id uuid NOT NULL REFERENCES live_events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

-- ADM-010: edited achievements keep their edits when the catalogue is re-seeded.
ALTER TABLE achievements ADD COLUMN edited_at timestamptz;
