-- Phase 5 batch D: virtual coins (non-cash, earned only for now), an item shop, consumables, gifting and
-- sponsored events. Coins can never be bought (until a legal review), sold, transferred or withdrawn.
-- Nothing is random: every item is shown with exactly what you get.

-- GAM-009: coins. 'purchased' is modelled so earned and bought coins are always kept apart, but buying is off.
CREATE TABLE coin_ledger (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount <> 0),
  origin text NOT NULL CHECK (origin IN ('earned', 'purchased')),
  reason text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coin_ledger_user_idx ON coin_ledger(user_id, created_at DESC);

-- MON-005: the shop. Cosmetics and consumables with a fixed, visible content. Priced in coins and/or money.
ALTER TABLE cosmetic_items DROP CONSTRAINT IF EXISTS cosmetic_items_source_check;
ALTER TABLE cosmetic_items ADD CONSTRAINT cosmetic_items_source_check CHECK (source IN ('starter', 'level', 'season', 'event', 'tournament', 'contributor', 'premium', 'shop'));
CREATE TABLE shop_items (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  kind text NOT NULL CHECK (kind IN ('cosmetic', 'consumable')),
  name text NOT NULL,
  description text NOT NULL,
  cosmetic_item_id text REFERENCES cosmetic_items(id),
  consumable text CHECK (consumable IN ('streak-shield')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10),
  price_coins integer CHECK (price_coins IS NULL OR price_coins > 0),
  price_minor integer CHECK (price_minor IS NULL OR price_minor > 0),
  currency text NOT NULL DEFAULT 'INR',
  max_per_user integer CHECK (max_per_user IS NULL OR max_per_user > 0),
  active boolean NOT NULL DEFAULT true,
  CHECK ((kind = 'cosmetic' AND cosmetic_item_id IS NOT NULL AND consumable IS NULL) OR (kind = 'consumable' AND consumable IS NOT NULL AND cosmetic_item_id IS NULL))
);

-- Where an owned item came from: earned in play, bought with coins, bought with money, or a gift.
ALTER TABLE user_items ADD COLUMN origin text NOT NULL DEFAULT 'earned' CHECK (origin IN ('earned', 'coins', 'money', 'gift'));

-- MON-006: consumables, counted per origin; each use is recorded once.
CREATE TABLE user_consumables (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consumable text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('earned', 'coins', 'money', 'gift')),
  quantity integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (user_id, consumable, origin)
);
CREATE TABLE consumable_uses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consumable text NOT NULL,
  origin text NOT NULL,
  target text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  used_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, consumable, target)
);

-- Shop purchases (coins or money), one row each, idempotent per client key.
CREATE TABLE shop_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  item_id text NOT NULL REFERENCES shop_items(id),
  paid_with text NOT NULL CHECK (paid_with IN ('coins', 'money')),
  price_coins integer,
  status text NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'refunded')),
  provider text,
  provider_ref text,
  idempotency_key text NOT NULL UNIQUE,
  gift_to uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
ALTER TABLE payments ADD COLUMN purchase_id uuid REFERENCES shop_purchases(id);

-- GAM-012: gifts between friends (paid with earned coins only). No free-text messages.
CREATE TABLE gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES shop_purchases(id),
  from_user uuid REFERENCES users(id) ON DELETE SET NULL,
  to_user uuid REFERENCES users(id) ON DELETE SET NULL,
  item_id text NOT NULL REFERENCES shop_items(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gifts_from_idx ON gifts(from_user, created_at DESC);

-- TRN-007: brand-sponsored events. Shown only after a second admin approves, with a signed contract.
ALTER TABLE live_events ADD COLUMN sponsor_name text;
ALTER TABLE live_events ADD COLUMN sponsor_contract_id uuid REFERENCES contracts(id);
ALTER TABLE live_events ADD COLUMN sponsor_set_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE live_events ADD COLUMN sponsor_approved_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE live_events ADD COLUMN sponsor_approved_at timestamptz;
