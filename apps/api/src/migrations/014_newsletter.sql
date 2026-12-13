-- Newsletter with double opt-in (SEO-005). No address is mailed again until its owner confirms.
CREATE TABLE newsletter_subscriptions (
  email citext PRIMARY KEY,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','unsubscribed')),
  token_hash text NOT NULL UNIQUE,          -- confirm and unsubscribe link token (sha256)
  consent_text text NOT NULL,               -- the exact wording the person agreed to
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  last_sent_at timestamptz
);
