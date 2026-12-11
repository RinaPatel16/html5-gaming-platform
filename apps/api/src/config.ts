const env = process.env;

function required(name: string, fallback?: string): string {
  const v = env[name] ?? fallback;
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}

const isProd = env.NODE_ENV === 'production';

export const config = {
  isProd,
  databaseUrl: required('DATABASE_URL', 'postgres://postgres@localhost:5432/h5dev'),
  apiPort: Number(env.API_PORT ?? 4000),
  gamesPort: Number(env.GAMES_PORT ?? 4100),
  webOrigin: required('WEB_ORIGIN', 'http://localhost:3000'),
  gamesOrigin: required('GAMES_ORIGIN', 'http://localhost:4100'),
  tokenSecret: isProd ? required('TOKEN_SECRET') : (env.TOKEN_SECRET ?? 'dev-only-insecure-secret'),
  sessionDays: 30,
  guestSessionDays: 180,
  brandName: env.BRAND_NAME ?? 'Joyloop',
  /** Mail: with no SMTP_URL, emails are stored in the email_outbox table and printed to the log (local development). */
  smtpUrl: env.SMTP_URL || null,
  mailFrom: env.MAIL_FROM ?? 'Joyloop <no-reply@localhost>',
  passwordResetMinutes: 30,
};

if (isProd && config.tokenSecret.length < 32) throw new Error('TOKEN_SECRET must be at least 32 characters in production');
