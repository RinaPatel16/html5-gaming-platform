import { createApp } from './app';
import { config } from './config';
import { createPool } from './db';
import { createGamesApp } from './gamesServer';
import { migrate } from './migrate';
import { seedCatalogue } from './seed';
import { startDigestJob } from './services/digest';
import { startRetentionJob } from './services/analytics';
import { captureError } from './logger';
import { enforceLicenceExpiry, runHealthChecks } from './providers/ops';
import { registeredAdapters } from './providers/registry';
import { startProviderSyncJob } from './providers/sync';
import { purgeAdViews } from './routes/ads';
import { expireSubscriptions, renewTestSubscriptions } from './services/payments';

const pool = createPool();

async function main() {
  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  if (process.env.SEED_ON_START !== '0') await seedCatalogue(pool);
  if (process.env.DIGEST_JOB !== '0') startDigestJob(pool);
  if (process.env.RETENTION_JOB !== '0') startRetentionJob(pool);
  // LIC-002/PRV-004: daily rights enforcement and provider game health checks.
  if (process.env.RIGHTS_JOB !== '0') {
    const hourlyBilling = () => { renewTestSubscriptions(pool).then(() => expireSubscriptions(pool)).catch((e) => captureError(e, { job: 'billing' })); };
    setInterval(hourlyBilling, 3_600_000).unref(); hourlyBilling();
    const daily = () => { purgeAdViews(pool).catch((e) => captureError(e, { job: 'ad-retention' })); enforceLicenceExpiry(pool).catch((e) => captureError(e, { job: 'licence-expiry' })); runHealthChecks(pool).catch((e) => captureError(e, { job: 'provider-health' })); };
    daily();
    setInterval(daily, 24 * 3600_000).unref();
  }
  // PRV-003: scheduled sync, only when configured and the provider flag is on.
  const syncHours = Number(process.env.PROVIDER_SYNC_HOURS ?? 0);
  if (syncHours > 0) startProviderSyncJob(pool, registeredAdapters(), syncHours * 3600_000, (e) => captureError(e, { job: 'provider-sync' }));
  const api = createApp(pool).listen(config.apiPort, () => console.log(`[api] http://localhost:${config.apiPort}/api/v1`));
  const games = createGamesApp().listen(config.gamesPort, () => console.log(`[games] ${config.gamesOrigin} (isolated games origin)`));
  const shutdown = () => {
    console.log('Shutting down...');
    api.close();
    games.close();
    pool.end().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
