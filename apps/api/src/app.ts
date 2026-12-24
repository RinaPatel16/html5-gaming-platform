import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import type pg from 'pg';
import { config } from './config';
import { csrfGuard, loadUser } from './auth';
import { ApiError, correlationId, errorHandler, requestLog } from './http';
import { telemetryFromEnv, tracing } from './services/telemetry';
import { authRoutes } from './routes/auth';
import { gameRoutes } from './routes/games';
import { playRoutes } from './routes/play';
import { meRoutes } from './routes/me';
import { adminRoutes } from './routes/admin';
import { discoveryRoutes } from './routes/discovery';
import { integrityRoutes } from './routes/integrity';
import { analyticsRoutes } from './routes/analytics';
import { supportRoutes } from './routes/support';
import { adminToolRoutes } from './routes/adminTools';
import { newsletterRoutes } from './routes/newsletter';
import { socialRoutes } from './routes/social';
import { liveOpsRoutes } from './routes/liveops';
import { communityRoutes } from './routes/community';
import { groupRoutes } from './routes/groups';
import { dailyRoutes } from './routes/daily';
import { providerRoutes } from './routes/providers';
import { adRoutes } from './routes/ads';
import { premiumRoutes } from './routes/premium';
import { economyRoutes } from './routes/economy';
import { developerRoutes } from './routes/developers';
import { devServiceRoutes } from './routes/devservices';
import { devCommunityRoutes } from './routes/devcommunity';
import { devTestingRoutes } from './routes/devtesting';
import { creationRoutes } from './routes/creations';
import { marketplaceRoutes } from './routes/marketplace';
import { pushRoutes } from './routes/push';
import { publisherRoutes } from './routes/publishers';
import { tenantRoutes } from './routes/tenants';
import { educationRoutes } from './routes/education';
import { innovationRoutes } from './routes/innovation';
import { padRoutes } from './routes/pads';
import { phoneRoutes } from './routes/phone';
import { handleWebhook, WebhookError } from './services/payments';
import { familyRoutes } from './routes/family';
import { roomRoutes } from './routes/rooms';
import { startSettingsRefresh } from './services/settings';
import { openApiSpec } from './openapi';
import { requestTenant, schoolClosed, tenantOrigins } from './services/tenants';

function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** CORS: only the portal origin, with credentials. Games origin is deliberately NOT allowed. */
let tenantOriginList: string[] = []; // white-label sites (I18N-002), refreshed from the database
function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.header('origin');
  if (origin && (origin === config.webOrigin || (config.adminOrigin && origin === config.adminOrigin) || tenantOriginList.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition,Retry-After,X-Request-Id');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE');
      res.setHeader('Access-Control-Allow-Headers', 'content-type,x-h5-client,x-request-id,x-h5-tenant');
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
  }
  next();
}

export function createApp(db: pg.Pool) {
  startSettingsRefresh(db);
  const refreshTenants = () => tenantOrigins(db).then((o) => { tenantOriginList = o; }).catch(() => undefined);
  void refreshTenants();
  setInterval(refreshTenants, 30_000).unref();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.isProd ? 1 : false);
  app.use(correlationId, tracing(telemetryFromEnv()), requestLog, securityHeaders, cors);
  // Payment webhooks are verified against the exact bytes the provider signed, so keep them.
  app.use(express.json({ limit: '64kb', verify: (req, _res, buf) => { if ((req as { url?: string }).url?.startsWith('/api/v1/payments/webhook/')) (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use(cookieParser());

  app.get('/health', async (_req, res) => {
    const started = Date.now();
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok', db: 'ok', dbLatencyMs: Date.now() - started, version: '0.1.0' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'down' });
    }
  });

  // Provider webhooks (MON-004): no session or CSRF header; the signature is the authentication.
  app.post('/api/v1/payments/webhook/:provider', async (req, res) => {
    const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
    if (!raw) { res.status(400).json({ error: { code: 'bad_request', message: 'Expected a JSON body' } }); return; }
    try { res.json(await handleWebhook(db, req.params.provider, raw, req.headers)); }
    catch (e) { if (e instanceof WebhookError) { res.status(400).json({ error: { code: 'bad_signature', message: e.message } }); return; } throw e; }
  });

  const v1 = express.Router();
  v1.use(loadUser(db), csrfGuard);
  // CMP-003: school sites close social, user-content and commerce areas.
  v1.use(async (req, _res, next) => {
    try {
      if (req.header('x-h5-tenant') && schoolClosed(req.path) && (await requestTenant(db, req))?.profile === 'school') throw new ApiError(403, 'school_site', 'This is not available on a school site.');
      next();
    } catch (e) { next(e); }
  });
  v1.get('/openapi.json', (_req, res) => { res.json(openApiSpec); });
  v1.use('/auth', authRoutes(db));
  v1.use(gameRoutes(db));
  v1.use(playRoutes(db));
  v1.use(meRoutes(db));
  v1.use(adminRoutes(db));
  v1.use(discoveryRoutes(db));
  v1.use(integrityRoutes(db));
  v1.use(analyticsRoutes(db));
  v1.use(supportRoutes(db));
  v1.use(adminToolRoutes(db));
  v1.use(newsletterRoutes(db));
  v1.use(socialRoutes(db));
  v1.use(roomRoutes(db));
  v1.use(liveOpsRoutes(db));
  v1.use(communityRoutes(db));
  v1.use(groupRoutes(db));
  v1.use(familyRoutes(db));
  v1.use(dailyRoutes(db));
  v1.use(providerRoutes(db));
  v1.use(adRoutes(db));
  v1.use(premiumRoutes(db));
  v1.use(economyRoutes(db));
  v1.use(developerRoutes(db));
  v1.use(devServiceRoutes(db));
  v1.use(devCommunityRoutes(db));
  v1.use(devTestingRoutes(db));
  v1.use(creationRoutes(db));
  v1.use(marketplaceRoutes(db));
  v1.use(pushRoutes(db));
  v1.use(publisherRoutes(db));
  v1.use(tenantRoutes(db));
  v1.use(phoneRoutes(db));
  v1.use(educationRoutes(db));
  v1.use(innovationRoutes(db));
  v1.use(padRoutes(db));
  v1.use((_req, _res, next) => next(new ApiError(404, 'not_found', 'Unknown API route')));
  app.use('/api/v1', v1);
  app.use((_req, res) => { res.status(404).json({ error: { code: 'not_found', message: 'Not found' } }); });
  app.use(errorHandler);
  return app;
}
