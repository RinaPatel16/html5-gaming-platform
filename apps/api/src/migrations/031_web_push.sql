-- OPS-010: web push. Opt-in per browser; each notification is pushed at most once, never in quiet hours.
CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (char_length(endpoint) <= 1000),
  p256dh text NOT NULL,
  auth text NOT NULL,
  failures integer NOT NULL DEFAULT 0,
  last_ok_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
-- 'sent', or why it was not pushed (quiet hours, off for this kind, no subscription).
ALTER TABLE notifications ADD COLUMN push_state text;
CREATE INDEX notifications_push_due ON notifications(created_at) WHERE push_state IS NULL;
