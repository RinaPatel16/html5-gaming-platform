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
};

if (isProd && config.tokenSecret.length < 32) throw new Error('TOKEN_SECRET must be at least 32 characters in production');
