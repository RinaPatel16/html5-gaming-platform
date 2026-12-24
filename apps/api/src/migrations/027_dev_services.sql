-- Developer services (Phase 6 C): server API keys, per-game player data, relay rooms for developer multiplayer games.

-- DEV-006/DEV-007: keys for a developer's own server (analytics API, identity checks). Stored hashed; shown once.
CREATE TABLE dev_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- DEV-009: small per-player values a game keeps on the platform. Previews write to their own scope.
CREATE TABLE game_data (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL DEFAULT 'live' CHECK (scope IN ('live','preview')),
  key text NOT NULL CHECK (key ~ '^[A-Za-z0-9_.-]{1,64}$'),
  value jsonb NOT NULL,
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 4096),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id, scope, key)
);
CREATE INDEX game_data_user_idx ON game_data(user_id);

-- DEV-010: in relay rooms the server cannot referee, so both players report the result and must agree.
ALTER TABLE rooms ADD COLUMN reports smallint[] NOT NULL DEFAULT '{null,null}';
