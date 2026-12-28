import { trainCoPlay } from './services/recommendations';
import { configuredSearch, setSearchEngine } from './services/search';
import { createApp } from './app';
import { config } from './config';
import { createPool } from './db';
import { createGamesApp } from './gamesServer';
import { migrate } from './migrate';
import { seedCatalogue, seedOncePerVersion } from './seed';
import { ensureFirstAdmin } from './services/createAdmin';
import { startDigestJob } from './services/digest';
import { startRetentionJob } from './services/analytics';
import { captureError } from './logger';
import { enforceLicenceExpiry, runHealthChecks } from './providers/ops';
import { registeredAdapters } from './providers/registry';
import { runProviderSync } from './providers/sync';
import { setRateStore } from './http';
import { connect, RedisRateStore, startJobs, type ScheduledJob } from './services/redis';
import { purgeAdViews } from './routes/ads';
import { dispatchPush } from './services/push';
import { dispatchWebhooks } from './services/partners';
import { tenantOrigins } from './services/tenants';
import { expireSubscriptions, renewTestSubscriptions } from './services/payments';

const pool = createPool();

async function main() {
  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  // 'version': hosts that sleep and wake often load the games list once per deployed version (APP_VERSION).
  if (process.env.SEED_ON_START === 'version') await seedOncePerVersion(pool, process.env.APP_VERSION);
  else if (process.env.SEED_ON_START !== '0') await seedCatalogue(pool);
  if (await ensureFirstAdmin(pool)) console.log('[db] created the first admin account from ADMIN_EMAIL and ADMIN_PASSWORD');
  if (process.env.DIGEST_JOB !== '0') startDigestJob(pool);
  if (process.env.RETENTION_JOB !== '0') startRetentionJob(pool);
  // LIC-002/PRV-004: daily rights enforcement and provider game health checks.
  // FND-015: with Redis, rate limits are shared and each scheduled job runs once across instances (BullMQ).
  if (config.redisUrl) setRateStore(new RedisRateStore(connect(config.redisUrl)));
  const jobs: ScheduledJob[] = [];
  if (process.env.RIGHTS_JOB !== '0') {
    const hourlyBilling = () => renewTestSubscriptions(pool).then(() => expireSubscriptions(pool));
    const daily = () => Promise.all([purgeAdViews(pool), enforceLicenceExpiry(pool), runHealthChecks(pool)]);
    jobs.push({ name: 'billing', everyMs: 3_600_000, run: hourlyBilling }, { name: 'daily-rights', everyMs: 24 * 3600_000, run: daily });
    if (!config.redisUrl) { hourlyBilling().catch((e) => captureError(e, { job: 'billing' })); daily().catch((e) => captureError(e, { job: 'daily-rights' })); }
  }
  // PRV-003: scheduled sync, only when configured and the provider flag is on.
  const syncHours = Number(process.env.PROVIDER_SYNC_HOURS ?? 0);
  if (syncHours > 0) jobs.push({ name: 'provider-sync', everyMs: syncHours * 3600_000, run: () => runProviderSync(pool, registeredAdapters()) });
  // OPS-010: push new notifications every 15 seconds (each notice once, never in quiet hours).
  if (process.env.PUSH_JOB !== '0') jobs.push({ name: 'web-push', everyMs: 15_000, run: () => dispatchPush(pool) });
  if (process.env.WEBHOOK_JOB !== '0') jobs.push({ name: 'partner-webhooks', everyMs: 15_000, run: () => dispatchWebhooks(pool) });
  // REC-003: retrain the co-play model daily; it only switches on when the data is enough and it beats "most played".
  if (process.env.REC_JOB !== '0') jobs.push({ name: 'rec-coplay', everyMs: 24 * 3600_000, run: () => trainCoPlay(pool) });
  // SRC-013: an optional dedicated search engine, reindexed every 10 minutes (Postgres search otherwise).
  const engine = configuredSearch();
  setSearchEngine(engine);
  if (engine.name !== 'postgres') engine.reindex(pool).catch((e) => captureError(e, { job: 'search-reindex' }));
  if (engine.name !== 'postgres') jobs.push({ name: 'search-reindex', everyMs: 600_000, run: () => engine.reindex(pool) });
  const scheduler = startJobs(jobs, { onError: (e, job) => captureError(e, { job }) });
  const api = createApp(pool).listen(config.apiPort, () => console.log(`[api] http://localhost:${config.apiPort}/api/v1`));
  let tenantAncestors: string[] = [];
  const refreshAncestors = () => tenantOrigins(pool).then((o) => { tenantAncestors = o.filter((x) => /^https?:\/\/[a-z0-9.:-]+$/i.test(x)); }).catch(() => undefined);
  void refreshAncestors(); setInterval(refreshAncestors, 30_000).unref();
  const games = createGamesApp(undefined, () => tenantAncestors).listen(config.gamesPort, () => console.log(`[games] ${config.gamesOrigin} (isolated games origin)`));
  const shutdown = () => {
    console.log('Shutting down...');
    api.close();
    games.close();
    void scheduler.stop();
    pool.end().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
