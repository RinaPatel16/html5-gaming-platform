-- Phase 4 batch E: family profiles (UX-008), shared-device switching (PLY-027), level deep links and QR handoff (PLY-028).

-- A child profile is a credential-less profile (kind 'guest') owned by a parent account. It never gets an email,
-- password or public name, and is never merged into another account.
ALTER TABLE users ADD COLUMN managed_by uuid REFERENCES users(id);
CREATE INDEX users_managed_by_idx ON users(managed_by) WHERE managed_by IS NOT NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_age_band_check;
ALTER TABLE users ADD CONSTRAINT users_age_band_check CHECK (age_band IN ('under-13', '13-15', '16-17', '18+'));
ALTER TABLE users ADD CONSTRAINT users_under13_managed CHECK (age_band IS DISTINCT FROM 'under-13' OR managed_by IS NOT NULL);
-- The parent's PIN unlocks the parent profile on a shared family device.
ALTER TABLE users ADD COLUMN family_pin_hash text;
ALTER TABLE users ADD COLUMN family_pin_failures integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN family_pin_locked_until timestamptz;

-- Time settings per child profile.
CREATE TABLE family_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_minutes integer NOT NULL DEFAULT 60 CHECK (daily_minutes BETWEEN 0 AND 600), -- 0 = no daily limit
  bedtime_start smallint CHECK (bedtime_start BETWEEN 0 AND 23),
  bedtime_end smallint CHECK (bedtime_end BETWEEN 0 AND 23),
  timezone text NOT NULL DEFAULT 'UTC',
  picks_only boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Family collection: games the parent picked.
CREATE TABLE family_picks (
  parent_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (parent_id, game_id)
);

-- A shared family device: a browser the parent trusted, where profiles can be switched without signing in again.
CREATE TABLE family_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- Private family rooms: only the parent and their child profiles can take a seat.
ALTER TABLE rooms ADD COLUMN family_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_pool_check;
ALTER TABLE rooms ADD CONSTRAINT rooms_pool_check CHECK (pool IN ('adult', 'u16', 'guest', 'family'));

-- QR handoff: a one-time, ten-minute code that opens the same game (and level) on another device.
CREATE TABLE handoffs (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z2-9]{8}$'),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id),
  level integer CHECK (level BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz
);
