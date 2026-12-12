/**
 * Structured logging (FND-018). One JSON object per line in production (ready for any log collector);
 * readable lines in development. Never log request bodies, query strings, cookies or tokens.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';
type Fields = Record<string, unknown>;
type ErrorSink = (err: unknown, ctx: Fields) => void;

const json = process.env.LOG_FORMAT === 'json' || process.env.NODE_ENV === 'production';
const quiet = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
const sinks: ErrorSink[] = [];

export function formatLog(level: Level, msg: string, fields: Fields = {}, asJson = json): string {
  if (asJson) return JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  const extra = Object.entries(fields).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ');
  return `[${level}] ${msg}${extra ? ' ' + extra : ''}`;
}

export const log = {
  write(level: Level, msg: string, fields?: Fields) {
    if (quiet && level !== 'error') return;
    (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(formatLog(level, msg, fields) + '\n');
  },
  info: (msg: string, f?: Fields) => log.write('info', msg, f),
  warn: (msg: string, f?: Fields) => log.write('warn', msg, f),
  error: (msg: string, f?: Fields) => log.write('error', msg, f),
};

/** Hook for an external error tracker (e.g. Sentry) once the owner approves one. */
export function onError(sink: ErrorSink) { sinks.push(sink); }
export function captureError(err: unknown, ctx: Fields) {
  log.error('unhandled error', { ...ctx, error: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack?.split('\n').slice(0, 6).join(' | ') : undefined });
  for (const s of sinks) { try { s(err, ctx); } catch { /* a broken sink must not break the request */ } }
}
