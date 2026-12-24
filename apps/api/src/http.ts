import { MemoryRateStore, type RateStore } from './services/redis';
import { captureError, log } from './logger';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

export const notFound = (what = 'Resource') => new ApiError(404, 'not_found', `${what} not found`);
export const badRequest = (msg: string, details?: unknown) => new ApiError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'Sign in required') => new ApiError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not allowed') => new ApiError(403, 'forbidden', msg);
export const conflict = (msg: string) => new ApiError(409, 'conflict', msg);

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export function correlationId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header('x-request-id');
  const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

/** One structured line per request: id, method, path (no query string), status, duration. */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    log.info('request', { requestId: res.locals.requestId, method: req.method, path: req.path, status: res.statusCode, ms: Number((process.hrtime.bigint() - start) / 1_000_000n) });
  });
  next();
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = res.locals.requestId as string | undefined;
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    return;
  }
  const type = (err as { type?: string })?.type;
  if (type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body too large', requestId } });
    return;
  }
  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON', requestId } });
    return;
  }
  captureError(err, { requestId, method: req.method, path: (req.route?.path as string | undefined) ?? req.path, trace: res.locals.trace });
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong', requestId } });
}

/** In-memory fixed-window limiter. Single-instance only; move to Redis for multiple instances (ADR-006). */
let rateStore: RateStore = new MemoryRateStore();
/** Shared rate limits across instances (FND-015): server start swaps in the Redis store when REDIS_URL is set. */
export function setRateStore(store: RateStore) { rateStore = store; }
const fallback = new MemoryRateStore();

/** Counts one use of a quota (shared through Redis when set). Unlike rateLimit, tests cannot switch it off: partner quotas are part of the product. */
export async function hitQuota(key: string, windowMs: number) {
  return rateStore.hit(key, windowMs).catch(() => fallback.hit(key, windowMs));
}

export function rateLimit(name: string, max: number, windowMs: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (process.env.H5_DISABLE_RATE_LIMIT === '1') return next();
    const key = `${name}:${req.ip}`;
    // If Redis is unreachable, keep limiting in this process rather than letting everything through.
    const e = await rateStore.hit(key, windowMs).catch(() => fallback.hit(key, windowMs));
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - e.n)));
    if (e.n > max) {
      res.setHeader('Retry-After', String(Math.ceil(e.resetMs / 1000)));
      next(new ApiError(429, 'rate_limited', 'Too many requests, please slow down'));
      return;
    }
    next();
  };
}

export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(24),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
