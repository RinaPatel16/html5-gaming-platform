-- Educator programme (UX-010): verified teachers, classrooms with join codes, nickname-only members, simple reports.
CREATE TABLE educators (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  school text NOT NULL,
  role_title text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended')),
  status_reason text,
  terms_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE classrooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  educator_id uuid NOT NULL REFERENCES educators(user_id) ON DELETE CASCADE,
  name text NOT NULL,
  join_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  ends_at timestamptz NOT NULL DEFAULT now() + interval '120 days',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE classroom_games (
  classroom_id uuid NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  PRIMARY KEY (classroom_id, game_id)
);
CREATE TABLE classroom_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id uuid NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  UNIQUE (classroom_id, user_id)
);

-- Phone sign-in (USR-011): a verified phone on an existing account; one-time codes, hashed; a test SMS outbox.
CREATE TABLE user_phones (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone text NOT NULL UNIQUE,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE phone_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('link','login','carrier')),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ref text,
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phone_codes_phone_idx ON phone_codes(phone, created_at DESC);
CREATE TABLE sms_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  body text NOT NULL,
  provider text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Partner sign-in (I18N-003): a tenant's signed assertion links to one account per partner subject.
ALTER TABLE tenants ADD COLUMN sso_secret text;
CREATE TABLE partner_identities (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject)
);
CREATE TABLE partner_sso_nonces (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  jti text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, jti)
);
