-- Publisher portal and distribution (MKT-006..010, FND-017). Off behind the 'publisher-portal' flag.
CREATE TABLE publishers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  website text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended')),
  status_reason text,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  terms_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Secret API keys: only a hash is kept; the full key is shown once. Sandbox keys work before verification.
CREATE TABLE publisher_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL UNIQUE,
  key_hash text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('live','sandbox')),
  scopes text[] NOT NULL,
  rate_per_min int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX publisher_keys_pub_idx ON publisher_keys(publisher_id);

-- Sites allowed to embed this publisher's games (exact https origins).
CREATE TABLE publisher_domains (
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  origin text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, origin)
);

-- Games the publisher has picked to offer. Only distributable games can be picked.
CREATE TABLE publisher_games (
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, game_id)
);

-- A developer chooses whether partners may distribute their game (default no).
ALTER TABLE dev_games ADD COLUMN allow_distribution boolean NOT NULL DEFAULT false;

CREATE TABLE publisher_webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  failures int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id uuid NOT NULL REFERENCES publisher_webhooks(id) ON DELETE CASCADE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts int NOT NULL DEFAULT 0,
  last_status int,
  last_error text,
  next_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX webhook_deliveries_due_idx ON webhook_deliveries(next_at) WHERE status = 'pending';

-- Partner analytics: daily counts only, no player identifiers.
CREATE TABLE partner_stats (
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT CURRENT_DATE,
  kind text NOT NULL CHECK (kind IN ('embed_load','play_start','api_call','launch')),
  n int NOT NULL DEFAULT 0,
  PRIMARY KEY (publisher_id, game_id, day, kind)
);
