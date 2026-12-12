-- PRV-001/PRV-003: provider catalogue imports. Provider games keep their external launch URL and identity.
ALTER TABLE games ADD COLUMN provider_id text;
ALTER TABLE games ADD COLUMN provider_game_id text;
ALTER TABLE games ADD COLUMN launch_url text CHECK (launch_url IS NULL OR launch_url ~ '^https://');
ALTER TABLE games ADD COLUMN fingerprint text;
ALTER TABLE games ADD COLUMN provider_synced_at timestamptz;
CREATE UNIQUE INDEX games_provider_identity ON games(provider_id, provider_game_id) WHERE provider_id IS NOT NULL;
CREATE INDEX games_fingerprint ON games(fingerprint) WHERE fingerprint IS NOT NULL;
