-- Phase 3 engagement: quests, weekly challenge mode, notifications, referrals, reward rules.
INSERT INTO settings(key, value) VALUES ('rewards',
  '{"sessionXp":10,"practiceXp":5,"dailyXp":25,"sessionsPerDay":50,"visitXp":5,"featuredBonusXp":25,"questXpMultiplier":1,"referralXp":100,"referralMonthlyCap":10,"referralGamesNeeded":3}')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE game_sessions DROP CONSTRAINT game_sessions_mode_check;
ALTER TABLE game_sessions ADD CONSTRAINT game_sessions_mode_check CHECK (mode IN ('ranked','daily','practice','challenge','weekly','monthly'));
CREATE INDEX game_sessions_weekly ON game_sessions(game_id, daily_date, score DESC) WHERE mode IN ('weekly','monthly');
CREATE INDEX game_sessions_challenge_code ON game_sessions(challenge_code) WHERE challenge_code IS NOT NULL;
CREATE INDEX game_sessions_user_finished ON game_sessions(user_id, finished_at) WHERE status = 'finished';

CREATE TABLE quest_claims (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quest_id text NOT NULL,
  period_key text NOT NULL,
  xp integer NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, quest_id, period_key)
);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE notification_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs jsonb NOT NULL,
  last_digest_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN referral_code text UNIQUE;
CREATE TABLE referrals (
  referred_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  referrer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  CHECK (referred_id <> referrer_id)
);
CREATE INDEX referrals_referrer ON referrals(referrer_id, rewarded_at);
