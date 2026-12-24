import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { connect, RedisBus, RedisRateStore, startJobs } from '../src/services/redis';
import { rateLimit, setRateStore } from '../src/http';
import { MemoryRateStore } from '../src/services/redis';

/**
 * FND-015 with a real Redis: CI provides one (REDIS_TEST_URL); locally a throwaway redis-server is started on a spare port.
 * Separate connections stand in for separate API instances.
 */
const BIN = '/usr/bin/redis-server';
let url = process.env.REDIS_TEST_URL ?? '';
let server: ChildProcess | null = null;
const available = !!url || existsSync(BIN);

beforeAll(async () => {
  if (url || !available) return;
  const port = 6390 + Math.floor(Math.random() * 50);
  server = spawn(BIN, ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  url = `redis://127.0.0.1:${port}`;
  const r = connect(url);
  for (let i = 0; i < 50 && r.status !== 'ready'; i++) await new Promise((res) => setTimeout(res, 100));
  r.disconnect();
});
afterAll(() => { server?.kill(); setRateStore(new MemoryRateStore()); });

describe.skipIf(!available)('FND-015: Redis for more than one API instance', () => {
  it('counts rate limits across instances', async () => {
    const prefix = `t${Date.now()}:`; // one prefix: both "instances" must share the same keys
    const a = new RedisRateStore(connect(url), prefix);
    const b = new RedisRateStore(connect(url), prefix);
    expect((await a.hit('login:1.2.3.4', 60_000)).n).toBe(1);
    expect((await b.hit('login:1.2.3.4', 60_000)).n).toBe(2);
    const third = await a.hit('login:1.2.3.4', 60_000);
    expect(third.n).toBe(3);
    expect(third.resetMs).toBeGreaterThan(55_000);
    // Through the middleware: two "instances" behind the same Redis share one limit of 3.
    setRateStore(new RedisRateStore(connect(url), `m${Date.now()}:`));
    const mk = () => { const app = express(); app.get('/x', rateLimit('x', 3, 60_000), (_req, res) => { res.json({ ok: true }); }); app.use((e: { status: number }, _req: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(e.status).end(); }); return app; };
    const one = mk(), two = mk();
    const codes = [];
    const prev = process.env.H5_DISABLE_RATE_LIMIT;
    delete process.env.H5_DISABLE_RATE_LIMIT;
    try { for (const app of [one, two, one, two]) codes.push((await request(app).get('/x')).status); } finally { if (prev !== undefined) process.env.H5_DISABLE_RATE_LIMIT = prev; }
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it('fans live-room updates out to every instance', async () => {
    const a = new RedisBus(url), b = new RedisBus(url);
    const got: string[] = [];
    b.subscribe('rooms', (m) => got.push(m));
    await b.ready();
    await new Promise((r) => setTimeout(r, 100));
    await a.publish('rooms', 'ABC123');
    for (let i = 0; i < 20 && !got.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(got).toEqual(['ABC123']);
    await a.close(); await b.close();
  });

  it('runs each scheduled job once across instances', async () => {
    const queue = `jobs-${Date.now()}`;
    const ids: string[] = [];
    let runs = 0;
    const job = { name: 'tick', everyMs: 200, run: async () => { runs++; } };
    const one = startJobs([job], { redisUrl: url, queue, onRun: (j) => ids.push(String(j.id)) });
    const two = startJobs([job], { redisUrl: url, queue, onRun: (j) => ids.push(String(j.id)) });
    await new Promise((r) => setTimeout(r, 1500));
    await one.stop(); await two.stop();
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(new Set(ids).size).toBe(ids.length); // no run happened twice
    expect(runs).toBeLessThanOrEqual(9);        // one schedule, not one per instance
  });
});
