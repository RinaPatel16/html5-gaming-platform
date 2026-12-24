-- Phase 6 F: marketplace (MKT-001..005). Behind the 'marketplace' flag, off by default, and only with the test payment
-- provider until the owner approves a real provider, prices policy and the revenue share. No money moves in test mode.

-- MKT-005: versioned revenue-share contracts per studio. A sale records the version in force, so later changes never
-- rewrite past splits. The platform share is set by staff per contract (an owner decision; nothing is assumed).
CREATE TABLE revenue_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  platform_share_bp integer NOT NULL CHECK (platform_share_bp BETWEEN 0 AND 10000),
  hold_days integer NOT NULL DEFAULT 14 CHECK (hold_days BETWEEN 0 AND 120),
  terms text NOT NULL,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'accepted', 'superseded', 'declined')),
  offered_by uuid REFERENCES users(id) ON DELETE SET NULL,
  accepted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (studio_id, version)
);
CREATE UNIQUE INDEX revenue_contracts_one_active ON revenue_contracts(studio_id) WHERE status = 'accepted';

-- MKT-002: creator storefront look (fixed themes only, no custom code or CSS).
ALTER TABLE studios ADD COLUMN store_theme text NOT NULL DEFAULT 'classic' CHECK (store_theme IN ('classic', 'midnight', 'meadow', 'sunrise', 'arcade'));
ALTER TABLE studios ADD COLUMN store_tagline text NOT NULL DEFAULT '' CHECK (char_length(store_tagline) <= 140);

-- MKT-001: products are a released developer game or a downloadable asset pack. MKT-003: fixed price or pay what you want.
CREATE TABLE store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('game', 'asset-pack')),
  game_id uuid REFERENCES games(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  description text NOT NULL CHECK (char_length(description) BETWEEN 20 AND 2000),
  pricing text NOT NULL CHECK (pricing IN ('fixed', 'pwyw')),
  price_minor integer NOT NULL CHECK (price_minor >= 0),        -- fixed price, or the minimum for pay what you want
  suggested_minor integer CHECK (suggested_minor IS NULL OR suggested_minor >= price_minor),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  licence text NOT NULL DEFAULT '' CHECK (char_length(licence) <= 2000), -- asset packs: what buyers may do with them
  asset_sha256 text,
  asset_bytes integer,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'listed', 'delisted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'game') = (game_id IS NOT NULL))
);
CREATE UNIQUE INDEX store_products_one_per_game ON store_products(game_id) WHERE game_id IS NOT NULL;

-- MKT-004: bundles of products from several studios, each with a fixed share of the bundle price.
CREATE TABLE store_bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  description text NOT NULL DEFAULT '',
  price_minor integer NOT NULL CHECK (price_minor > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'listed', 'delisted')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE store_bundle_items (
  bundle_id uuid NOT NULL REFERENCES store_bundles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES store_products(id),
  share_bp integer NOT NULL CHECK (share_bp BETWEEN 1 AND 10000),
  PRIMARY KEY (bundle_id, product_id)
);

CREATE TABLE store_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  product_id uuid REFERENCES store_products(id),
  bundle_id uuid REFERENCES store_bundles(id),
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL,
  provider text NOT NULL,
  provider_ref text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'partially_refunded')),
  test_mode boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  UNIQUE (provider, provider_ref),
  CHECK ((product_id IS NULL) <> (bundle_id IS NULL))
);
CREATE INDEX store_orders_user_idx ON store_orders(user_id, created_at DESC);
ALTER TABLE payments ADD COLUMN store_order_id uuid REFERENCES store_orders(id);

CREATE TABLE store_entitlements (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES store_products(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES store_orders(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

-- Each paid order is split into revenue lines per studio under the contract version then in force.
CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL REFERENCES studios(id),
  period_end date NOT NULL,
  amount_minor integer NOT NULL,
  currency text NOT NULL,
  lines integer NOT NULL,
  status text NOT NULL DEFAULT 'calculated' CHECK (status IN ('calculated', 'approved', 'paid-test', 'held')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL, -- who ran the settlement; someone else approves
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (studio_id, period_end)
);
CREATE TABLE revenue_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES store_orders(id),
  studio_id uuid NOT NULL REFERENCES studios(id),
  product_id uuid NOT NULL REFERENCES store_products(id),
  contract_id uuid NOT NULL REFERENCES revenue_contracts(id),
  gross_minor integer NOT NULL,
  platform_minor integer NOT NULL,
  creator_minor integer NOT NULL,
  currency text NOT NULL,
  kind text NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale', 'refund')),
  payout_id uuid REFERENCES payouts(id),
  available_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (gross_minor = platform_minor + creator_minor)
);
CREATE INDEX revenue_lines_unsettled ON revenue_lines(studio_id) WHERE payout_id IS NULL;
