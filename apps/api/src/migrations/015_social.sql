-- Social foundations (Phase 4): friends, blocking, player reports, presence privacy and friend challenges.
-- There is no free-text messaging between players at all (SOC-022).
ALTER TABLE users ADD COLUMN friend_code text UNIQUE,
  ADD COLUMN presence text NOT NULL DEFAULT 'friends' CHECK (presence IN ('friends','nobody')),
  ADD COLUMN friend_requests text NOT NULL DEFAULT 'everyone' CHECK (friend_requests IN ('everyone','code-only','nobody')),
  ADD COLUMN last_seen_at timestamptz,
  ADD COLUMN playing_game_id uuid REFERENCES games(id) ON DELETE SET NULL;
-- Child-safe defaults (SOC-021): under-16 accounts are hidden and reachable only by a friend code they share.
UPDATE users SET presence='nobody', friend_requests='code-only' WHERE age_band='13-15';

CREATE TABLE friend_requests (
  from_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id),
  CHECK (from_id <> to_id)
);
CREATE INDEX friend_requests_to ON friend_requests(to_id, created_at DESC);

-- One row per direction, written together, so "my friends" is a single indexed lookup.
CREATE TABLE friendships (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
);

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE player_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('name','cheating','harassment','impersonation','child-safety','other')),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (reporter_id, reported_id, reason, status)
);
CREATE INDEX player_reports_open ON player_reports(status, created_at);

CREATE TABLE friend_challenges (
  id bigserial PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code text NOT NULL REFERENCES challenges(code) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (to_id, code)
);
