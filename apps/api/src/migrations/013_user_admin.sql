-- User administration (ADM-008): suspensions with an optional end date and a reason shown to the player.
ALTER TABLE users ADD COLUMN suspended_at timestamptz, ADD COLUMN suspended_until timestamptz, ADD COLUMN suspend_reason text;
