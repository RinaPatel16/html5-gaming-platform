-- Live two-player rooms (SOC-002, SOC-003, SOC-008, SOC-009). The server holds the state and checks every move.
CREATE TABLE rooms (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z2-9]{6}$'),
  game_id uuid NOT NULL REFERENCES games(id),
  kind text NOT NULL CHECK (kind IN ('private','quick')),
  pool text NOT NULL DEFAULT 'adult' CHECK (pool IN ('adult','u16','guest')),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','playing','over')),
  players uuid[] NOT NULL,                  -- seat 0 then seat 1
  moves smallint[] NOT NULL DEFAULT '{}',
  first_seat smallint NOT NULL DEFAULT 0,   -- who moves first this game; swaps on rematch
  winner smallint,                          -- seat, or -1 for a draw
  end_reason text,
  rematch smallint[] NOT NULL DEFAULT '{}',
  games_played integer NOT NULL DEFAULT 0,
  turn_started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rooms_quick ON rooms(game_id, pool, created_at) WHERE kind='quick' AND status='waiting';
CREATE TABLE room_results (
  id bigserial PRIMARY KEY,
  code text NOT NULL,
  game_id uuid NOT NULL REFERENCES games(id),
  players uuid[] NOT NULL,
  winner smallint,
  reason text NOT NULL,
  moves smallint[] NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX room_results_players ON room_results USING gin(players);
