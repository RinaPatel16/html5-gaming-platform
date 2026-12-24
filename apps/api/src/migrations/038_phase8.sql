-- Phase 8 (innovation). Each feature is opt-in or behind a flag; see docs/INNOVATION_REGISTER.md.

-- INN-002 Gaming Yearbook: off until the player turns it on.
ALTER TABLE users ADD COLUMN yearbook_opt_in boolean NOT NULL DEFAULT false;
-- PLY-031 adaptive help: suggestions based on recent runs, only with the player's consent.
ALTER TABLE users ADD COLUMN adaptive_help boolean NOT NULL DEFAULT false;

-- INN-008 Universal Game Profile: a player-made, revocable code that lets a partner read a public profile summary.
CREATE TABLE profile_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  reads integer NOT NULL DEFAULT 0,
  last_read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX profile_shares_user_idx ON profile_shares(user_id);

-- INN-010 Replay Studio: a player can publish one of their verified runs as a replay link.
ALTER TABLE game_sessions ADD COLUMN replay_public boolean NOT NULL DEFAULT false;

-- REC-003 co-play recommendations: computed only from consenting players, used only when validated.
CREATE TABLE rec_similar (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  similar_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  score real NOT NULL,
  together integer NOT NULL,
  PRIMARY KEY (game_id, similar_id)
);
CREATE TABLE rec_model_runs (
  id bigserial PRIMARY KEY,
  computed_at timestamptz NOT NULL DEFAULT now(),
  players integer NOT NULL,
  pairs integer NOT NULL,
  status text NOT NULL CHECK (status IN ('insufficient','not_better','active')),
  hit_rate real,
  baseline_hit_rate real
);

-- SOC-010 phone as controller: a big screen shows a code; a phone pairs and sends button presses.
CREATE TABLE pads (
  code text PRIMARY KEY,
  screen_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  paired_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '2 hours'
);

-- DIS-027 licensed retro collections: a collection that may only hold games under an active licence.
ALTER TABLE collections ADD COLUMN licensed_only boolean NOT NULL DEFAULT false;
