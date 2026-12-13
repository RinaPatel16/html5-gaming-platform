-- Admin tools (ADM-009): config history with rollback, and soft deletion with a trash for collections and banners.
CREATE TABLE settings_history (
  id bigserial PRIMARY KEY,
  key text NOT NULL,
  value jsonb NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reason text NOT NULL,
  rolled_back_from bigint REFERENCES settings_history(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settings_history_key ON settings_history(key, id DESC);
-- The values in force today become version 1 of each setting.
INSERT INTO settings_history(key, value, reason, created_at) SELECT key, value, 'starting value', updated_at FROM settings;

ALTER TABLE collections ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE banners ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES users(id) ON DELETE SET NULL;
