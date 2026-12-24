-- Phase 6 E: player creations. Level editor with moderated user levels (STU-011) and template mini games (STU-013).
-- A creation is plain settings that our own games read; no player code is stored or run.
CREATE TABLE creations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('level', 'mini')),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 60),
  config jsonb NOT NULL,
  -- private: only the author can play it. pending: shared, waiting for a moderator. approved: public.
  status text NOT NULL DEFAULT 'private' CHECK (status IN ('private', 'pending', 'approved', 'rejected', 'hidden')),
  hold_reasons text[] NOT NULL DEFAULT '{}',
  decision_reason text,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  plays integer NOT NULL DEFAULT 0,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX creations_public_idx ON creations(kind, status, created_at DESC);
CREATE INDEX creations_author_idx ON creations(author_id, created_at DESC);
ALTER TABLE game_sessions ADD COLUMN creation_id uuid REFERENCES creations(id) ON DELETE SET NULL;

ALTER TABLE content_reports DROP CONSTRAINT IF EXISTS content_reports_kind_check;
ALTER TABLE content_reports ADD CONSTRAINT content_reports_kind_check CHECK (kind IN ('thread','post','review','idea','media','group','devlog','collection','creation'));
