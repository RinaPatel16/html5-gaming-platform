-- Challenge Links (TRN-005): a player shares a finished run; friends play the same seed and try to beat it.
CREATE TABLE challenges (
  code text PRIMARY KEY,
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id),
  source_session_id uuid NOT NULL UNIQUE REFERENCES game_sessions(id) ON DELETE CASCADE,
  seed bigint NOT NULL,
  target_score integer NOT NULL CHECK (target_score >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX challenges_creator ON challenges(creator_id, created_at DESC);

ALTER TABLE game_sessions DROP CONSTRAINT game_sessions_mode_check;
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_mode_check CHECK (mode IN ('ranked','daily','practice','challenge'));
ALTER TABLE game_sessions ADD COLUMN challenge_code text REFERENCES challenges(code) ON DELETE SET NULL;
CREATE INDEX game_sessions_challenge ON game_sessions(challenge_code, score DESC) WHERE challenge_code IS NOT NULL;
