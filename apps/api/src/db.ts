import pg from 'pg';
import { config } from './config';
import { captureError } from './logger';

// Return BIGINT (int8) as JS number for seeds/counters (values are kept < 2^53).
pg.types.setTypeParser(20, (v) => Number(v));
// Keep DATE as 'YYYY-MM-DD' strings to avoid timezone shifts.
pg.types.setTypeParser(1082, (v) => v);

export type Db = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(url = config.databaseUrl): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000, statement_timeout: 10_000 });
  // A database restart or a sleeping hosted database closes idle connections. The pool replaces them; without a listener Node would exit.
  pool.on('error', (e) => captureError(e, { task: 'db-idle-connection' }));
  return pool;
}

export async function withTx<T>(pool: pg.Pool, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
