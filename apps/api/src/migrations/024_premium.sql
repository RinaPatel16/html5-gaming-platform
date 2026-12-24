-- Phase 5 batch C: premium plans, a payment provider interface with a test provider, receipts, refunds,
-- premium benefits (extra save slots, premium cosmetics, detailed stats, subscriber games) and a contracts register.
-- Everything is behind the 'subscriptions' flag (off). No real provider is connected; no money moves.

-- Plans. Prices are not decided: a plan with no price cannot be bought.
CREATE TABLE plans (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL,
  period text NOT NULL CHECK (period IN ('month', 'year')),
  price_minor integer CHECK (price_minor IS NULL OR price_minor > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  benefits text[] NOT NULL,
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  plan_id text NOT NULL REFERENCES plans(id),
  provider text NOT NULL,
  provider_ref text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'past_due', 'canceled', 'expired')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  grace_until timestamptz,
  canceled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
CREATE UNIQUE INDEX subscriptions_one_live ON subscriptions(user_id) WHERE status IN ('pending', 'active', 'past_due');

-- Payments and receipts. Amounts are in minor units (paise, cents). Kept for accounting after an account is deleted.
CREATE SEQUENCE receipt_seq START 1001;
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  subscription_id uuid REFERENCES subscriptions(id),
  provider text NOT NULL,
  provider_ref text NOT NULL,
  description text NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL,
  status text NOT NULL CHECK (status IN ('succeeded', 'failed', 'refunded', 'partially_refunded')),
  refunded_minor integer NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  receipt_no text UNIQUE,
  period_start timestamptz,
  period_end timestamptz,
  test_mode boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref),
  CHECK (refunded_minor <= amount_minor)
);
CREATE INDEX payments_user_idx ON payments(user_id, created_at DESC);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  reason text NOT NULL,
  provider_ref text NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Provider webhook events, stored once by event id so a replayed or duplicated event changes nothing.
CREATE TABLE payment_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  outcome text,
  PRIMARY KEY (provider, event_id)
);

ALTER TABLE entitlements ADD COLUMN subscription_id uuid REFERENCES subscriptions(id);
CREATE INDEX entitlements_sub_idx ON entitlements(subscription_id);

-- Extra save slots (premium): slots 4 to 6.
ALTER TABLE saves DROP CONSTRAINT IF EXISTS saves_slot_check;
ALTER TABLE saves ADD CONSTRAINT saves_slot_check CHECK (slot BETWEEN 1 AND 6);
ALTER TABLE save_active_slot DROP CONSTRAINT IF EXISTS save_active_slot_slot_check;
ALTER TABLE save_active_slot ADD CONSTRAINT save_active_slot_slot_check CHECK (slot BETWEEN 1 AND 6);

-- Premium cosmetics: usable while the benefit lasts, never sold one by one, never random.
ALTER TABLE cosmetic_items DROP CONSTRAINT IF EXISTS cosmetic_items_source_check;
ALTER TABLE cosmetic_items ADD CONSTRAINT cosmetic_items_source_check CHECK (source IN ('starter', 'level', 'season', 'event', 'tournament', 'contributor', 'premium'));

-- Subscriber-exclusive games (MON-009).
ALTER TABLE games ADD COLUMN subscriber_only boolean NOT NULL DEFAULT false;

-- Contracts register (ADM-011): providers, ad networks, payment providers, sponsors.
CREATE TABLE contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  counterparty text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('game-provider', 'ad-network', 'payment-provider', 'sponsor', 'other')),
  status text NOT NULL CHECK (status IN ('draft', 'awaiting-owner', 'signed', 'ended')),
  starts_at date,
  ends_at date,
  value_minor bigint,
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  document_ref text,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
