import { createApp } from './app';
import { config } from './config';
import { createPool } from './db';
import { createGamesApp } from './gamesServer';
import { migrate } from './migrate';
import { seedCatalogue } from './seed';
import { startDigestJob } from './services/digest';
import { startRetentionJob } from './services/analytics';

const pool = createPool();

async function main() {
  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  if (process.env.SEED_ON_START !== '0') await seedCatalogue(pool);
  if (process.env.DIGEST_JOB !== '0') startDigestJob(pool);
  if (process.env.RETENTION_JOB !== '0') startRetentionJob(pool);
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
