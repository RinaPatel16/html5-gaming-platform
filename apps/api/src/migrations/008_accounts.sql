-- Phase 3 accounts and safety: age band, profile settings, email verification, TOTP MFA, consent records.
ALTER TABLE users ADD COLUMN age_band text CHECK (age_band IN ('13-15','16-17','18+'));
ALTER TABLE users ADD COLUMN avatar text NOT NULL DEFAULT 'star';
ALTER TABLE users ADD COLUMN show_on_leaderboards boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN mfa_secret text;            -- AES-256-GCM encrypted TOTP secret
ALTER TABLE users ADD COLUMN mfa_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN mfa_last_step bigint;       -- last accepted TOTP step (replay protection)

CREATE TABLE email_verifications (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_verifications_user ON email_verifications(user_id);

CREATE TABLE mfa_recovery_codes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

-- Short-lived second-step tokens after a correct password when MFA is on.
CREATE TABLE mfa_challenges (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guest_id uuid,
  guest_progress text NOT NULL DEFAULT 'merge',
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL
);

-- Consent records (SEC-013): what was chosen, when, and under which policy version. Append-only.
CREATE TABLE consent_records (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  analytics boolean NOT NULL,
  marketing boolean NOT NULL,
  policy_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_records_user ON consent_records(user_id, created_at DESC);

-- Responsible disclosure inbox (SEC-014): reports from the /security page, visible to admins only.
CREATE TABLE security_reports (
  id bigserial PRIMARY KEY,
  summary text NOT NULL,
  details text NOT NULL,
  contact text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','triaged','fixed','not-an-issue')),
  created_at timestamptz NOT NULL DEFAULT now()
);
