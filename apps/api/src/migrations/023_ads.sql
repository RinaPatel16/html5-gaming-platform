-- Phase 5 batch B: ads framework (MON-001, MON-002, MON-007). Everything stays off behind the 'ads' flag.

-- Consent for ad measurement and frequency capping tied to an account. Without it, ads are contextual and
-- nothing is linked to the person.
ALTER TABLE consent_records ADD COLUMN ads boolean NOT NULL DEFAULT false;

-- Benefits a player holds (ad-free, extra save slots...). Filled by premium (batch C); read by ads now.
CREATE TABLE entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  benefit text NOT NULL,
  source text NOT NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entitlements_user_idx ON entitlements(user_id, benefit);

-- Creatives. 'house' = our own promotions, the only network until an ad provider is approved.
CREATE TABLE ad_creatives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network text NOT NULL DEFAULT 'house' CHECK (network IN ('house')),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  format text NOT NULL CHECK (format IN ('banner','native','interstitial','rewarded')),
  title text NOT NULL CHECK (length(title) BETWEEN 2 AND 80),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 200),
  link text NOT NULL CHECK (link ~ '^/[A-Za-z0-9/_?=&.-]*$'),
  audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all','16+')),
  duration_s int NOT NULL DEFAULT 0 CHECK (duration_s BETWEEN 0 AND 60),
  weight int NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),
  active boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  seed_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per ad served. user_id is kept only with ads consent or for a rewarded view (needed to grant the reward),
-- and is cleared after 30 days; the counts stay.
CREATE TABLE ad_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creative_id uuid NOT NULL REFERENCES ad_creatives(id) ON DELETE CASCADE,
  placement text NOT NULL CHECK (placement IN ('banner','native','interstitial','rewarded')),
  page text,
  game_id uuid REFERENCES games(id) ON DELETE SET NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  impression_at timestamptz,
  click_at timestamptz,
  completed_at timestamptz,
  invalid_reason text,
  rewarded_xp int NOT NULL DEFAULT 0
);
CREATE INDEX ad_views_user_idx ON ad_views(user_id, placement, issued_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX ad_views_day_idx ON ad_views(issued_at);

-- What an ad network says it counted, for reconciliation (MON-007). Entered by staff or a future adapter.
CREATE TABLE ad_network_reports (
  day date NOT NULL,
  network text NOT NULL,
  impressions int NOT NULL CHECK (impressions >= 0),
  clicks int NOT NULL CHECK (clicks >= 0),
  revenue_micros bigint NOT NULL DEFAULT 0 CHECK (revenue_micros >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  entered_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, network)
);
