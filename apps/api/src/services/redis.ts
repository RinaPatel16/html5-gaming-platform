import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { Queue, Worker, type Job } from 'bullmq';
import { config } from '../config';

/**
 * Shared state for running more than one API instance (FND-015). With REDIS_URL set: rate limits are counted in Redis,
 * live-room updates fan out over Redis pub/sub, and scheduled jobs run once across instances through BullMQ.
 * Without it everything stays in this process, which is right for the single localhost instance (ADR-012).
 */
let lastWarn = 0;
export function connect(url: string) {
  const r = new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
  // ioredis reconnects by itself; warn at most once a minute instead of crashing on an unhandled error event.
  r.on('error', (e: Error) => { if (Date.now() - lastWarn > 60_000) { lastWarn = Date.now(); console.warn(`[redis] ${e.message}`); } });
  return r;
}

/* ---------- Rate limits ---------- */
export interface RateStore { hit(key: string, windowMs: number): Promise<{ n: number; resetMs: number }> }
export class MemoryRateStore implements RateStore {
  private hits = new Map<string, { n: number; reset: number }>();
  async hit(key: string, windowMs: number) {
    const now = Date.now();
    let e = this.hits.get(key);
    if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; this.hits.set(key, e); }
    e.n++;
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k);
    return { n: e.n, resetMs: e.reset - now };
  }
}
/** Fixed window per key: INCR, and set the expiry on the first hit. Every instance sees the same count. */
export class RedisRateStore implements RateStore {
  constructor(private r: Redis, private prefix = 'h5:rl:') {}
  async hit(key: string, windowMs: number) {
    const k = this.prefix + key;
    const out = await this.r.multi().incr(k).pttl(k).exec();
    const n = Number(out?.[0]?.[1] ?? 1);
    let ttl = Number(out?.[1]?.[1] ?? -1);
    if (ttl < 0) { await this.r.pexpire(k, windowMs); ttl = windowMs; }
    return { n, resetMs: ttl };
  }
}

/* ---------- Pub/sub ---------- */
export interface Bus { publish(channel: string, message: string): Promise<void>; subscribe(channel: string, fn: (message: string) => void): void; close(): Promise<void> }
export class LocalBus implements Bus {
  private e = new EventEmitter().setMaxListeners(1000);
  async publish(channel: string, message: string) { this.e.emit(channel, message); }
  subscribe(channel: string, fn: (message: string) => void) { this.e.on(channel, fn); }
  async close() { this.e.removeAllListeners(); }
}
export class RedisBus implements Bus {
  private pub: Redis;
  private sub: Redis;
  private fns = new Map<string, ((m: string) => void)[]>();
  constructor(url: string, private prefix = 'h5:bus:') {
    this.pub = connect(url);
    this.sub = connect(url);
    this.sub.on('message', (ch: string, m: string) => { for (const f of this.fns.get(ch.slice(this.prefix.length)) ?? []) f(m); });
  }
  async publish(channel: string, message: string) { await this.pub.publish(this.prefix + channel, message); }
  subscribe(channel: string, fn: (message: string) => void) {
    if (!this.fns.has(channel)) { this.fns.set(channel, []); void this.sub.subscribe(this.prefix + channel); }
    this.fns.get(channel)!.push(fn);
  }
  /** Resolves once the subscriber connection has joined every channel (used by tests). */
  async ready() { while (this.sub.status !== 'ready') await new Promise((r) => setTimeout(r, 20)); }
  async close() { this.pub.disconnect(); this.sub.disconnect(); }
}

let bus: Bus | null = null;
export function sharedBus(): Bus {
  bus ??= config.redisUrl ? new RedisBus(config.redisUrl) : new LocalBus();
  return bus;
}

/* ---------- Scheduled jobs ---------- */
export interface ScheduledJob { name: string; everyMs: number; run: () => Promise<unknown> }
/**
 * Runs jobs on a schedule. With Redis, BullMQ keeps one schedule per job name, so each run happens once even when
 * several API instances start the same jobs. Without Redis, a timer in this process.
 */
export function startJobs(jobs: ScheduledJob[], opts: { redisUrl?: string | null; queue?: string; onError?: (e: unknown, job: string) => void; onRun?: (job: Job) => void } = {}) {
  const url = opts.redisUrl === undefined ? config.redisUrl : opts.redisUrl;
  if (!url) {
    const timers = jobs.map((j) => { const t = setInterval(() => { j.run().catch((e) => opts.onError?.(e, j.name)); }, j.everyMs); t.unref(); return t; });
    return { stop: async () => { for (const t of timers) clearInterval(t); } };
  }
  const name = opts.queue ?? 'h5-jobs';
  const queue = new Queue(name, { connection: connect(url) });
  for (const j of jobs) void queue.upsertJobScheduler(j.name, { every: j.everyMs }, { name: j.name, opts: { removeOnComplete: 100, removeOnFail: 100 } });
  const byName = new Map(jobs.map((j) => [j.name, j]));
  const worker = new Worker(name, async (job) => {
    opts.onRun?.(job);
    await byName.get(job.name)?.run();
  }, { connection: connect(url), concurrency: 1, name: `api-${randomUUID().slice(0, 8)}` });
  worker.on('failed', (job, e) => opts.onError?.(e, job?.name ?? 'unknown'));
  return { stop: async () => { await worker.close(); await queue.close(); }, queue, worker };
}
