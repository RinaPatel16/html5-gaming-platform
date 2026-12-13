-- Phase 3 discovery: collections, banners, ratings, update notes, media, recommendations opt-out, series, players filter.
ALTER TABLE homepage_sections DROP CONSTRAINT homepage_sections_kind_check;
ALTER TABLE homepage_sections ADD CONSTRAINT homepage_sections_kind_check CHECK (kind IN
  ('featured','new','popular','category','daily','continue','time','mood','originals','collection','for-you','device','top-rated','rising','hidden-gems','exclusives'));

ALTER TABLE games ADD COLUMN players text NOT NULL DEFAULT 'single' CHECK (players IN ('single','local-multi','online-multi'));
ALTER TABLE games ADD COLUMN exclusive boolean NOT NULL DEFAULT false;
CREATE INDEX games_series_idx ON games(series) WHERE series IS NOT NULL;

CREATE TABLE series (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL,
  description text NOT NULL DEFAULT ''
);

-- Editor picks and curated playlists (DIS-014).
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'playlist' CHECK (kind IN ('editor-picks','playlist')),
  visible boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE collection_games (
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  sort integer NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (collection_id, game_id)
);

-- Promotional banners (DIS-011): internal promotions only (no ads), scheduled.
CREATE TABLE banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text CHECK (link IS NULL OR link ~ '^/([A-Za-z0-9_?=&.-][A-Za-z0-9/_?=&.-]*)?$'),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  visible boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Likes/dislikes from players who actually finished the game (GD-016).
CREATE TABLE game_ratings (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  value smallint NOT NULL CHECK (value IN (-1, 1)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);
CREATE INDEX game_ratings_game ON game_ratings(game_id);

-- Per-game update notes (GD-017).
CREATE TABLE game_updates (
  id bigserial PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  version text NOT NULL,
  notes text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, version)
);

-- Screenshots and trailers (GD-003). Paths are on the games origin; trailers are optional.
CREATE TABLE game_media (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('screenshot','trailer')),
  path text NOT NULL,
  alt text NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, path)
);

-- Personalisation controls (REC-002): opt out entirely, or reset to ignore earlier history.
ALTER TABLE users ADD COLUMN personalised boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN personalisation_reset_at timestamptz;
