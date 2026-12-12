-- Admin-editable settings (badge rules etc.) and per-game personal resets.
CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings(key, value) VALUES ('badges', '{"newDays": 30, "updatedDays": 14, "trendingMinPlays7d": 100}');

-- USR-022: a player can reset their own progress in one game. Ranked history and the reward ledger are
-- untouched; personal bests are counted from runs after the reset.
CREATE TABLE game_resets (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  reset_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);
