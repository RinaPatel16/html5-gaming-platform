-- Community (Phase 4 batch D1): forums, reviews, reports and moderation, polls and feature voting,
-- contributor badges and the friends activity feed.

ALTER TABLE cosmetic_items DROP CONSTRAINT IF EXISTS cosmetic_items_source_check;
ALTER TABLE cosmetic_items ADD CONSTRAINT cosmetic_items_source_check CHECK (source IN ('starter', 'level', 'season', 'event', 'tournament', 'contributor'));

-- SOC-012: friends see each other's activity unless the player turns it off. Under-16s start with it off.
ALTER TABLE users ADD COLUMN share_activity boolean NOT NULL DEFAULT true;
UPDATE users SET share_activity=false WHERE age_band='13-15';

-- SOC-013: forums.
CREATE TABLE forum_categories (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort integer NOT NULL DEFAULT 0,
  staff_only boolean NOT NULL DEFAULT false
);
CREATE TABLE forum_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL REFERENCES forum_categories(slug),
  game_id uuid REFERENCES games(id),
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'pending', 'hidden', 'removed')),
  pinned boolean NOT NULL DEFAULT false,
  locked boolean NOT NULL DEFAULT false,
  reply_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_post_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  search tsvector GENERATED ALWAYS AS (setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('simple', body), 'B')) STORED
);
CREATE INDEX forum_threads_cat_idx ON forum_threads(category, pinned DESC, last_post_at DESC);
CREATE INDEX forum_threads_search_idx ON forum_threads USING gin(search);
CREATE TABLE forum_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES forum_threads(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'pending', 'hidden', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', body)) STORED
);
CREATE INDEX forum_posts_thread_idx ON forum_posts(thread_id, created_at);
CREATE INDEX forum_posts_search_idx ON forum_posts USING gin(search);

-- GD-015: written reviews, one per player per game, from players who finished it.
CREATE TABLE game_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'pending', 'hidden', 'removed')),
  helpful integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  UNIQUE (game_id, user_id)
);
CREATE TABLE review_votes (
  review_id uuid NOT NULL REFERENCES game_reviews(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (review_id, user_id)
);

-- Reports on community content. Three distinct reports hide an item until a moderator looks.
CREATE TABLE content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('thread', 'post', 'review', 'idea')),
  target_id uuid NOT NULL,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('spam', 'harassment', 'hate', 'personal-info', 'child-safety', 'cheating', 'other')),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One open report per person per item; after a decision the same person can report again.
CREATE UNIQUE INDEX content_reports_open_uq ON content_reports(kind, target_id, reporter_id) WHERE status = 'open';

-- SOC-014: polls run by staff, and feature ideas from players with one vote each.
CREATE TABLE polls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question text NOT NULL,
  options jsonb NOT NULL,
  closes_at timestamptz NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TABLE poll_votes (
  poll_id uuid NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id)
);
CREATE TABLE feature_ideas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'planned', 'done', 'declined', 'removed')),
  staff_note text,
  votes integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE feature_votes (
  idea_id uuid NOT NULL REFERENCES feature_ideas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (idea_id, user_id)
);
