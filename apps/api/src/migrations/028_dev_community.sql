-- Phase 6 D: developer community (devlogs, jams, featured developers, creator collections) and trust signals.

-- DEV-012: devlogs, screened like other community posts; followers of the game are told.
CREATE TABLE devlogs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  body text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 8000),
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','pending','hidden','removed')),
  hold_reasons text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz
);
CREATE INDEX devlogs_game_idx ON devlogs(dev_game_id, created_at DESC);
ALTER TABLE content_reports DROP CONSTRAINT IF EXISTS content_reports_kind_check;
ALTER TABLE content_reports ADD CONSTRAINT content_reports_kind_check CHECK (kind IN ('thread','post','review','idea','media','group','devlog','collection'));

-- DEV-015: game jams. Prizes are recognition only (featured placement, a profile badge); never cash.
CREATE TABLE jams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL,
  theme text NOT NULL,
  description text NOT NULL DEFAULT '',
  rules text NOT NULL DEFAULT '',
  submit_from timestamptz NOT NULL,
  submit_until timestamptz NOT NULL,
  vote_until timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (submit_from < submit_until AND submit_until < vote_until)
);
CREATE TABLE jam_entries (
  jam_id uuid NOT NULL REFERENCES jams(id) ON DELETE CASCADE,
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  submitted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jam_id, dev_game_id)
);
CREATE TABLE jam_votes (
  jam_id uuid NOT NULL REFERENCES jams(id) ON DELETE CASCADE,
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
  weight real NOT NULL CHECK (weight >= 0 AND weight <= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jam_id, dev_game_id, user_id)
);

-- DIS-025: staff pick developers to feature.
ALTER TABLE developers ADD COLUMN featured_at timestamptz;

-- DIS-029: developers' own collections of games on the platform.
CREATE TABLE creator_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_id uuid NOT NULL REFERENCES developers(user_id) ON DELETE CASCADE,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  game_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(game_ids) <= 24),
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','pending','hidden','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (developer_id, slug)
);

-- GD-020: AI-use statement for games that are not from the developer portal. Our own originals were written with
-- AI assistance (code and generated art), and the label says so; provider games stay unlabelled (unknown).
ALTER TABLE games ADD COLUMN ai_disclosure text CHECK (ai_disclosure IN ('none','assets','code','assets-and-code'));
UPDATE games SET ai_disclosure='assets-and-code' WHERE source='original';

-- SOC-018/SOC-019: staff can open a build in review to trusted community reviewers. Their weighted votes are advice for
-- the staff reviewer, never the decision.
ALTER TABLE users ADD COLUMN trusted_reviewer_at timestamptz;
ALTER TABLE dev_builds ADD COLUMN community_review boolean NOT NULL DEFAULT false;
CREATE TABLE build_votes (
  build_id uuid NOT NULL REFERENCES dev_builds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote text NOT NULL CHECK (vote IN ('approve','concerns')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 600),
  weight real NOT NULL CHECK (weight >= 0 AND weight <= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (build_id, user_id)
);

-- DEV-018: audience tests. Opted-in players try an approved build; the build passes when the cohort is complete and
-- every threshold is met.
ALTER TABLE users ADD COLUMN playtester_at timestamptz;
CREATE TABLE audience_tests (
  build_id uuid PRIMARY KEY REFERENCES dev_builds(id) ON DELETE CASCADE,
  cohort integer NOT NULL CHECK (cohort BETWEEN 5 AND 500),
  min_finish_pct integer NOT NULL CHECK (min_finish_pct BETWEEN 0 AND 100),
  max_fail_pct integer NOT NULL CHECK (max_fail_pct BETWEEN 0 AND 100),
  min_like_pct integer NOT NULL CHECK (min_like_pct BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','passed','failed','stopped')),
  started_by uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE TABLE audience_events (
  build_id uuid NOT NULL REFERENCES dev_builds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('offered','opened','loaded','failed','finished','liked','disliked')),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (build_id, user_id, stage)
);

-- DEV-019: thumbnail tests. Variant B is shown to half of the players (stable per browser); views and clicks per day.
CREATE TABLE thumb_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dev_game_id uuid NOT NULL REFERENCES dev_games(id) ON DELETE CASCADE,
  path_b text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ended')),
  winner text CHECK (winner IN ('a','b')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE UNIQUE INDEX thumb_tests_one_running ON thumb_tests(dev_game_id) WHERE status='running';
CREATE TABLE thumb_stats (
  test_id uuid NOT NULL REFERENCES thumb_tests(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT current_date,
  variant text NOT NULL CHECK (variant IN ('a','b')),
  views integer NOT NULL DEFAULT 0,
  clicks integer NOT NULL DEFAULT 0,
  PRIMARY KEY (test_id, day, variant)
);
