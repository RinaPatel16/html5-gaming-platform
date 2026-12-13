-- Phase 3 analytics (ANA-001/002/003).
-- Product events are stored only for players who opted in to analytics; each event has a client id so retries are not double-counted.
CREATE TABLE analytics_events (
  id bigserial PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  props jsonb NOT NULL DEFAULT '{}',
  path text,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_events_name_time ON analytics_events(name, occurred_at);
CREATE INDEX analytics_events_user ON analytics_events(user_id);

-- Game load outcomes: anonymous daily counters, no identifiers, so they need no consent (operational health).
CREATE TABLE load_stats (
  day date NOT NULL,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ok integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  total_ms bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, game_id)
);

-- Experiments with guardrails (ANA-003).
CREATE TABLE experiments (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9-]{2,40}$'),
  description text NOT NULL,
  variants jsonb NOT NULL,              -- [{ "key": "control", "weight": 50 }, ...]
  guardrail jsonb NOT NULL,             -- { "metric": "finish_rate", "maxDrop": 0.1, "minSample": 50 }
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','stopped')),
  stop_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  stopped_at timestamptz
);
CREATE TABLE experiment_assignments (
  experiment_key text NOT NULL REFERENCES experiments(key) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  variant text NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (experiment_key, user_id)
);
