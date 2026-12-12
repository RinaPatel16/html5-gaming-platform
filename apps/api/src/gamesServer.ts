import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config';

export const GAMES_DIST = join(dirname(fileURLToPath(import.meta.url)), '../../../games/dist');

/**
 * Serves game builds from a SEPARATE origin (charter §10/§37). Games cannot read the portal's
 * cookies or storage, can only be framed by the portal, and get no network access beyond their own origin.
 * Production: per-game subdomains on a dedicated registrable domain behind a CDN (see ARCHITECTURE.md).
 */
export function createGamesApp(dist = GAMES_DIST) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // thumbnails are displayed by the portal
    // CSP on every response (HTML, scripts, SVG thumbnails), not just pages (review Info).
    {
      res.setHeader('Content-Security-Policy', [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
        "media-src 'self' blob:", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
        `frame-ancestors ${config.webOrigin}`,
      ].join('; '));
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    }
    next();
  });
  if (!existsSync(dist)) console.warn(`[games] build folder missing: ${dist} (run pnpm --filter @h5/games build)`);
  app.use(express.static(dist, { maxAge: config.isProd ? '1h' : 0, index: ['index.html'], dotfiles: 'deny', redirect: false }));
  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use((_req, res) => { res.status(404).type('text/plain').send('Not found'); });
  return app;
}
