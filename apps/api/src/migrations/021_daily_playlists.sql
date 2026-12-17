-- Phase 4 batch G: Game of the Day (INN-018), daily trivia and facts with review (DIS-028), player playlists (INN-004).
ALTER TABLE homepage_sections DROP CONSTRAINT homepage_sections_kind_check;
ALTER TABLE homepage_sections ADD CONSTRAINT homepage_sections_kind_check CHECK (kind IN
  ('featured','new','popular','category','daily','continue','time','mood','originals','collection','for-you','device','top-rated','rising','hidden-gems','exclusives','game-of-the-day'));

-- Staff can pin a game for a day; otherwise the pick is a fair daily rotation over published games.
CREATE TABLE game_of_the_day (
  day date PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  note text CHECK (note IS NULL OR length(note) <= 200),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Editorial daily items. A second staff member must approve before anything is shown.
-- publish_on NULL = evergreen pool used on days with nothing scheduled.
CREATE TABLE editorial_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('trivia','fact')),
  publish_on date,
  body text NOT NULL CHECK (length(body) BETWEEN 10 AND 400),
  choices text[] CHECK (choices IS NULL OR array_length(choices, 1) BETWEEN 2 AND 4),
  answer int,
  explanation text CHECK (explanation IS NULL OR length(explanation) <= 400),
  source text CHECK (source IS NULL OR length(source) <= 200),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected')),
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewer_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  seed_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'trivia') = (choices IS NOT NULL AND answer IS NOT NULL)),
  CHECK (answer IS NULL OR (answer >= 0 AND answer < array_length(choices, 1)))
);
CREATE UNIQUE INDEX editorial_one_per_day ON editorial_items(kind, publish_on) WHERE status = 'approved' AND publish_on IS NOT NULL;

-- Player playlists ("remix collections"): private or shared by unlisted link; can be copied ("remixed").
CREATE TABLE playlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z2-9]{10}$'),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 2 AND 60),
  description text CHECK (description IS NULL OR length(description) <= 200),
  shared boolean NOT NULL DEFAULT false,
  remixed_from uuid REFERENCES playlists(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX playlists_owner_idx ON playlists(owner_id);
CREATE TABLE playlist_games (
  playlist_id uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  sort int NOT NULL,
  PRIMARY KEY (playlist_id, game_id)
);
