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
  /** Optional Redis for shared rate limits, live-room fan-out and scheduled jobs across API instances (FND-015). */
  redisUrl: env.REDIS_URL || null,
  gamesPort: Number(env.GAMES_PORT ?? 4100),
  /** Loopback port of the certification harness that frames developer builds in a headless browser (DEV-013). */
  certPort: Number(env.CERT_PORT ?? 4199),
  webOrigin: required('WEB_ORIGIN', 'http://localhost:3000'),
  /** FND-016: when set, staff tools answer only to the separate admin site (and to callers that send no Origin, such as scripts). */
  adminOrigin: env.ADMIN_ORIGIN || null as string | null,
  gamesOrigin: required('GAMES_ORIGIN', 'http://localhost:4100'),
  tokenSecret: isProd ? required('TOKEN_SECRET') : (env.TOKEN_SECRET ?? 'dev-only-insecure-secret'),
  sessionDays: 30,
  guestSessionDays: 180,
  dailySeedSecret: env.DAILY_SEED_SECRET ?? (isProd ? required('TOKEN_SECRET') : (env.TOKEN_SECRET ?? 'dev-only-insecure-secret')),
  brandName: env.BRAND_NAME ?? 'Joyloop',
  /** Mail: with no SMTP_URL, emails are stored in the email_outbox table and printed to the log (local development). */
  smtpUrl: env.SMTP_URL || null,
  mailFrom: env.MAIL_FROM ?? 'Joyloop <no-reply@localhost>',
  passwordResetMinutes: 30,
  emailVerifyHours: 48,
  /** Staff (admin/editor) must have two-step sign-in on before using the admin API (ADM-007). Default on in production. */
  requireStaffMfa: env.REQUIRE_STAFF_MFA ? env.REQUIRE_STAFF_MFA === '1' : isProd,
  minimumAge: 13,
  /** Shared screenshots and clips (SOC-016, SOC-017). Kept outside the web roots and served only through the API. */
  /** Header a trusted CDN sets with the visitor's country (e.g. cf-ipcountry). Unset = never trust a header (LIC-002). */
  geoHeader: env.GEO_HEADER?.toLowerCase() || null,
  mediaDir: env.MEDIA_DIR ?? new URL('../data/media/', import.meta.url).pathname,
};

const smtpProblem = config.smtpUrl ? smtpUrlProblem(config.smtpUrl) : null;
if (smtpProblem) throw new Error(smtpProblem);
if (isProd && !config.smtpUrl) throw new Error('SMTP_URL is required in production (emails must be delivered, and reset links must never be stored readable)');
if (config.gamesOrigin === config.webOrigin) throw new Error('GAMES_ORIGIN must differ from WEB_ORIGIN, otherwise games could escape the sandbox');
if (isProd && config.tokenSecret.length < 32) throw new Error('TOKEN_SECRET must be at least 32 characters in production');

/** Says what is wrong with an SMTP_URL without repeating it, because it holds the mail password. */
export function smtpUrlProblem(value: string): string | null {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url && (url.protocol === 'smtp:' || url.protocol === 'smtps:') && url.hostname) return null;
  return 'SMTP_URL must be a whole line like smtp://LOGIN:KEY@mail.example.com:587, not only the key (its value is not shown here)';
}
