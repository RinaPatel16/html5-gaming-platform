-- Phase 3 play and score integrity: variants, game versions, server-revealed cards, hint policy,
-- board resets/snapshots, score review and appeals, save slots.
ALTER TABLE games ADD COLUMN variants text[] NOT NULL DEFAULT '{standard}';
ALTER TABLE games ADD COLUMN default_variant text NOT NULL DEFAULT 'standard';
ALTER TABLE games ADD COLUMN hint_policy jsonb NOT NULL DEFAULT '{"mode":"unranked","penalty":0}';

ALTER TABLE game_sessions ADD COLUMN variant text NOT NULL DEFAULT 'standard';
ALTER TABLE game_sessions ADD COLUMN game_version text;
ALTER TABLE game_sessions ADD COLUMN reveal_log jsonb;          -- server-held flip log for hidden-deck games (SCR-013)
ALTER TABLE game_sessions ADD COLUMN fixed_variant boolean NOT NULL DEFAULT false;
ALTER TABLE game_sessions ADD COLUMN hints integer NOT NULL DEFAULT 0;
ALTER TABLE game_sessions ADD COLUMN raw_score integer;         -- score before any hint penalty (PLY-020)
ALTER TABLE game_sessions DROP CONSTRAINT game_sessions_status_check;
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_status_check CHECK (status IN ('started','finished','rejected','removed'));
ALTER TABLE game_sessions ADD COLUMN review_note text;
CREATE INDEX game_sessions_variant_board ON game_sessions(game_id, variant, status, mode, score DESC);

ALTER TABLE challenges ADD COLUMN variant text NOT NULL DEFAULT 'standard';

-- Reviewed: a moderator reinstated the score after an appeal (SCR-009).
ALTER TABLE game_sessions DROP CONSTRAINT game_sessions_integrity_check;
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_integrity_check CHECK (integrity IN ('verified','plausible','unverified','reviewed'));

-- Existing Pair Bloom runs carry their garden size in the replay; give them their variant so boards split correctly.
UPDATE game_sessions s SET variant = s.replay->>'level' FROM games g
  WHERE g.id=s.game_id AND g.slug='pair-bloom' AND jsonb_typeof(s.replay)='object' AND s.replay->>'level' IN ('sprout','bloom','garden');
UPDATE challenges c SET variant = s.variant FROM game_sessions s WHERE s.id=c.source_session_id;

-- Board resets (SCR-009): entries finished before reset_at no longer count on that board.
CREATE TABLE board_resets (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  variant text NOT NULL,
  reset_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, variant)
);

-- Weekly snapshots (SCR-009): the final top entries of each finished week, kept for history.
CREATE TABLE board_snapshots (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  variant text NOT NULL,
  period_key text NOT NULL,
  entries jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, variant, period_key)
);

-- Appeals (SCR-009): a player can ask for a human review of a rejected or removed score, once per session.
CREATE TABLE score_appeals (
  session_id uuid PRIMARY KEY REFERENCES game_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','reinstated')),
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

-- Save slots (PLY-026): slot 1 is the default the game loads.
ALTER TABLE saves ADD COLUMN slot smallint NOT NULL DEFAULT 1 CHECK (slot BETWEEN 1 AND 3);
ALTER TABLE saves ADD COLUMN label text;
ALTER TABLE saves DROP CONSTRAINT saves_pkey;
ALTER TABLE saves ADD PRIMARY KEY (user_id, game_id, slot);
CREATE TABLE save_active_slot (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 3),
  PRIMARY KEY (user_id, game_id)
);
