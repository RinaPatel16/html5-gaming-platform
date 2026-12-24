import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { onError } from '../logger';

/**
 * Error tracking and trace export (FND-020) over OTLP/HTTP JSON, so any OpenTelemetry collector or OTLP-capable tracker
 * can receive them. Nothing is sent unless OTEL_EXPORTER_OTLP_ENDPOINT is set; which service to use is an owner choice.
 * Only method, route pattern, status and timing are exported: never bodies, query strings, cookies or tokens.
 */
interface Span { traceId: string; spanId: string; parentSpanId?: string; name: string; start: bigint; end: bigint; attrs: Record<string, string | number>; error: boolean }
interface LogRecord { time: bigint; traceId?: string; spanId?: string; message: string; attrs: Record<string, string> }

const hex = (n: number) => randomBytes(n).toString('hex');
const nowNs = () => BigInt(Date.now()) * 1_000_000n;
const attr = (k: string, v: string | number) => ({ key: k, value: typeof v === 'number' ? { intValue: String(v) } : { stringValue: v } });

export class OtlpExporter {
  private spans: Span[] = [];
  private logs: LogRecord[] = [];
  private timer: NodeJS.Timeout;
  constructor(private endpoint: string, private service = 'joyloop-api', private headers: Record<string, string> = {}, flushMs = 5000) {
    this.timer = setInterval(() => { void this.flush(); }, flushMs);
    this.timer.unref();
  }
  span(s: Span) { this.spans.push(s); if (this.spans.length >= 200) void this.flush(); }
  error(r: LogRecord) { this.logs.push(r); void this.flush(); }
  private resource() { return { attributes: [attr('service.name', this.service), attr('deployment.environment', process.env.NODE_ENV ?? 'development')] }; }
  async flush() {
    const spans = this.spans.splice(0), logs = this.logs.splice(0);
    const post = (path: string, body: unknown) => fetch(`${this.endpoint.replace(/\/$/, '')}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...this.headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    const jobs: Promise<unknown>[] = [];
    if (spans.length) jobs.push(post('/v1/traces', { resourceSpans: [{ resource: this.resource(), scopeSpans: [{ scope: { name: 'joyloop' }, spans: spans.map((s) => ({
      traceId: s.traceId, spanId: s.spanId, ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}), name: s.name, kind: 2,
      startTimeUnixNano: String(s.start), endTimeUnixNano: String(s.end), attributes: Object.entries(s.attrs).map(([k, v]) => attr(k, v)), status: { code: s.error ? 2 : 1 },
    })) }] }] }));
    if (logs.length) jobs.push(post('/v1/logs', { resourceLogs: [{ resource: this.resource(), scopeLogs: [{ scope: { name: 'joyloop' }, logRecords: logs.map((l) => ({
      timeUnixNano: String(l.time), severityNumber: 17, severityText: 'ERROR', body: { stringValue: l.message },
      ...(l.traceId ? { traceId: l.traceId, spanId: l.spanId } : {}), attributes: Object.entries(l.attrs).map(([k, v]) => attr(k, v)),
    })) }] }] }));
    await Promise.all(jobs);
  }
  stop() { clearInterval(this.timer); return this.flush(); }
}

/** W3C trace context: continue an incoming trace or start one; tell the caller which trace this was. */
export function tracing(exporter: OtlpExporter | null) {
  return (req: Request, res: Response, next: NextFunction) => {
    const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-0[01]$/.exec(req.header('traceparent') ?? '');
    const traceId = m?.[1] ?? hex(16), parent = m?.[2], spanId = hex(8);
    res.locals.trace = { traceId, spanId };
    res.setHeader('traceparent', `00-${traceId}-${spanId}-01`);
    if (exporter) {
      const start = nowNs();
      res.on('finish', () => {
        // The route pattern (/games/:slug), not the real path, so no ids or names end up in traces.
        const route = (req.route?.path as string | undefined) ?? 'unmatched';
        exporter.span({ traceId, spanId, parentSpanId: parent, name: `${req.method} ${req.baseUrl}${typeof route === 'string' ? route : ''}`, start, end: nowNs(),
          attrs: { 'http.request.method': req.method, 'http.route': `${req.baseUrl}${route}`, 'http.response.status_code': res.statusCode }, error: res.statusCode >= 500 });
      });
    }
    next();
  };
}

let exporter: OtlpExporter | null = null;
/** Turns on export when configured; errors from captureError are sent as OTLP error logs with their trace. */
export function telemetryFromEnv(): OtlpExporter | null {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint || exporter) return exporter;
  const headers = Object.fromEntries((process.env.OTEL_EXPORTER_OTLP_HEADERS ?? '').split(',').map((p) => p.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0]) as [string, string][]);
  exporter = new OtlpExporter(endpoint, process.env.OTEL_SERVICE_NAME ?? 'joyloop-api', headers);
  const ex = exporter;
  onError((err, ctx) => {
    const e = err instanceof Error ? err : new Error(String(err));
    const t = ctx.trace as { traceId: string; spanId: string } | undefined;
    ex.error({ time: nowNs(), traceId: t?.traceId, spanId: t?.spanId, message: e.message,
      attrs: { 'exception.type': e.name, 'exception.message': e.message, 'exception.stacktrace': (e.stack ?? '').split('\n').slice(0, 12).join('\n'), ...(ctx.job ? { job: String(ctx.job) } : {}), ...(ctx.path ? { 'http.route': String(ctx.path) } : {}) } });
  });
  return exporter;
}
