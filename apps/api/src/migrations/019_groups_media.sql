-- Community (Phase 4 batch D2): teams and clubs, follows, upcoming games and wishlists, shared images and clips.

-- SOC-006 / SOC-007 / INN-014: teams (small, competitive, invite code) and clubs (bigger, interest-based, open or code).
CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('team', 'club')),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  game_id uuid REFERENCES games(id),
  owner_id uuid NOT NULL REFERENCES users(id),
  join_policy text NOT NULL DEFAULT 'code' CHECK (join_policy IN ('open', 'code')),
  invite_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE group_members (
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'officer', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user_idx ON group_members(user_id);
-- Club discussions are forum threads that only members can see.
ALTER TABLE forum_threads ADD COLUMN group_id uuid REFERENCES groups(id) ON DELETE CASCADE;

-- GD-018: follow a game or a developer; told about updates and new releases.
CREATE TABLE follows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('game', 'developer')),
  target text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, target)
);
CREATE INDEX follows_target_idx ON follows(kind, target);

-- DIS-039: announced games and wishlists. Released entries point at the published game.
CREATE TABLE upcoming_games (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL,
  description text NOT NULL,
  developer text NOT NULL,
  expected text NOT NULL,
  status text NOT NULL DEFAULT 'announced' CHECK (status IN ('announced', 'released', 'cancelled')),
  game_id uuid REFERENCES games(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);
CREATE TABLE wishlists (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  upcoming_slug text NOT NULL REFERENCES upcoming_games(slug) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, upcoming_slug)
);

-- SOC-016 / SOC-017: shared screenshots and gameplay clips. Always checked by a moderator before anyone else sees them.
CREATE TABLE media_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id),
  kind text NOT NULL CHECK (kind IN ('image', 'video')),
  mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'video/mp4', 'video/webm')),
  bytes integer NOT NULL,
  sha256 text NOT NULL,
  caption text NOT NULL DEFAULT '',
  credit text NOT NULL DEFAULT '',
  consent_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'removed')),
  review_note text,
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_shares_game_idx ON media_shares(game_id, status, created_at DESC);

ALTER TABLE content_reports DROP CONSTRAINT IF EXISTS content_reports_kind_check;
ALTER TABLE content_reports ADD CONSTRAINT content_reports_kind_check CHECK (kind IN ('thread', 'post', 'review', 'idea', 'media', 'group'));
