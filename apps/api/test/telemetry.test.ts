import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import express from 'express';
import request from 'supertest';
import { telemetryFromEnv, tracing } from '../src/services/telemetry';
import { captureError } from '../src/logger';
import { errorHandler } from '../src/http';

/** FND-020: a local stand-in for an OpenTelemetry collector receives traces and error logs over OTLP/HTTP JSON. */
let collector: Server;
let endpoint = '';
const received: { path: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
beforeAll(async () => {
  collector = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { received.push({ path: req.url ?? '', body: JSON.parse(raw) }); res.writeHead(200).end('{}'); });
  });
  await new Promise<void>((r) => collector.listen(0, '127.0.0.1', () => r()));
  endpoint = `http://127.0.0.1:${(collector.address() as { port: number }).port}`;
});
afterAll(() => { collector.close(); delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT; });

describe('FND-020: error tracking and trace export', () => {
  it('exports a span per request with the route pattern only, continues incoming traces, and sends errors with their trace', async () => {
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = endpoint;
    process.env.OTEL_SERVICE_NAME = 'test-api';
    process.env.OTEL_EXPORTER_OTLP_HEADERS = 'x-api-key=k';
    const ex = telemetryFromEnv()!;
    const app = express();
    app.use(tracing(ex));
    app.get('/games/:slug', (_req, res) => { res.json({ ok: true }); });
    app.get('/boom', () => { throw new Error('kaboom'); });
    app.use(errorHandler);
    const parent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    const r = await request(app).get('/games/secret-slug?token=abc').set('traceparent', parent).expect(200);
    expect(r.headers.traceparent).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);
    await request(app).get('/boom').expect(500);
    await ex.flush();
    const allSpans = () => received.filter((x) => x.path === '/v1/traces').flatMap((x) => x.body.resourceSpans[0].scopeSpans[0].spans);
    for (let i = 0; i < 40 && allSpans().length < 2; i++) await new Promise((res) => setTimeout(res, 50));
    const traces = received.find((x) => x.path === '/v1/traces')!.body;
    const spans = allSpans();
    expect(traces.resourceSpans[0].resource.attributes).toContainEqual({ key: 'service.name', value: { stringValue: 'test-api' } });
    const s1 = spans.find((s: { name: string }) => s.name === 'GET /games/:slug');
    expect(s1).toMatchObject({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', parentSpanId: '00f067aa0ba902b7', status: { code: 1 } });
    expect(JSON.stringify(spans)).not.toContain('secret-slug');
    expect(JSON.stringify(spans)).not.toContain('token');
    expect(spans.find((s: { name: string }) => s.name === 'GET /boom').status.code).toBe(2);
    const logs = received.find((x) => x.path === '/v1/logs')!.body.resourceLogs[0].scopeLogs[0].logRecords;
    const boomSpan = spans.find((s: { name: string }) => s.name === 'GET /boom');
    expect(logs[0]).toMatchObject({ severityText: 'ERROR', body: { stringValue: 'kaboom' }, traceId: boomSpan.traceId });
    // captureError outside a request (a job) still reaches the tracker.
    captureError(new Error('job failed'), { job: 'billing' });
    await ex.flush();
    for (let i = 0; i < 20 && !received.some((x) => JSON.stringify(x.body).includes('job failed')); i++) await new Promise((res) => setTimeout(res, 50));
    expect(received.some((x) => x.path === '/v1/logs' && JSON.stringify(x.body).includes('job failed'))).toBe(true);
    await ex.stop();
  });
});

import { setup, auth } from './helpers';
import { config } from '../src/config';
import { hashPassword } from '../src/security';

describe('FND-016: staff tools only from the separate admin site', () => {
  it('refuses a staff session from the player site once an admin origin is set, and allows the admin site and scripts', async () => {
    const { pool, app } = await setup();
    await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','siteadmin@example.com','siteadmin','Site Admin',$1,'admin') ON CONFLICT DO NOTHING", [await hashPassword('staff password 123')]);
    const tok = (await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'siteadmin@example.com', password: 'staff password 123' }).expect(200)).body.token as string;
    const before = config.adminOrigin;
    (config as { adminOrigin: string | null }).adminOrigin = 'http://admin.localhost:3001';
    try {
      const fromPlayerSite = await request(app).get('/api/v1/admin/games').set(auth(tok)).set('Origin', config.webOrigin).expect(403);
      expect(fromPlayerSite.body.error.code).toBe('admin_site_only');
      const fromAdmin = await request(app).get('/api/v1/admin/games').set(auth(tok)).set('Origin', 'http://admin.localhost:3001').expect(200);
      expect(fromAdmin.headers['access-control-allow-origin']).toBe('http://admin.localhost:3001');
      await request(app).get('/api/v1/admin/games').set(auth(tok)).expect(200); // a script with no Origin
      // Player features on the player site are unaffected.
      await request(app).get('/api/v1/auth/me').set(auth(tok)).set('Origin', config.webOrigin).expect(200);
    } finally {
      (config as { adminOrigin: string | null }).adminOrigin = before;
      await pool.end();
    }
  });
});
