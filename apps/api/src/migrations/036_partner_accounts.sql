-- Partner sign-in accounts (I18N-003) have no email or password: the partner vouches for them.
ALTER TABLE users ADD COLUMN auth_source text NOT NULL DEFAULT 'password' CHECK (auth_source IN ('password','partner'));
ALTER TABLE users DROP CONSTRAINT users_check;
ALTER TABLE users ADD CONSTRAINT users_check CHECK (kind = 'guest' OR (username IS NOT NULL AND (auth_source = 'partner' OR (email IS NOT NULL AND password_hash IS NOT NULL))));
