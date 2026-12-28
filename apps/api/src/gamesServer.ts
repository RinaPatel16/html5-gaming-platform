import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config';
import { BUILDS_DIR } from './services/devbuilds';

export const GAMES_DIST = join(dirname(fileURLToPath(import.meta.url)), '../../../games/dist');

/** Offline Game Vault (PRF-005): a tiny page that stores a game for offline play. The portal origin is passed in
 * a data attribute so the script only ever returns to the portal. */
export const vaultPage = (portal: string) => `<!doctype html><html lang="en" data-portal="${portal}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Saving for offline play</title></head><body style="font:16px system-ui;padding:24px"><p id="msg" role="status">Saving this game for offline play…</p><script src="/vault.js"></script></body></html>`;

/**
 * Serves game builds from a SEPARATE origin (charter §10/§37). Games cannot read the portal's
 * cookies or storage, can only be framed by the portal, and get no network access beyond their own origin.
 * Production: per-game subdomains on a dedicated registrable domain behind a CDN (see ARCHITECTURE.md).
 */
/** `extraAncestors`: white-label sites (I18N-002) that may also frame games. */
export function createGamesApp(dist = GAMES_DIST, extraAncestors: () => string[] = () => []) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // thumbnails are displayed by the portal
    // CSP on every response (HTML, scripts, SVG thumbnails), not just pages (review Info).
    {
      res.setHeader('Content-Security-Policy', [
        // blob: and 'wasm-unsafe-eval' are what engines need (Unity starts its framework from a blob: URL and compiles
        // WebAssembly; Construct uses workers). Both only run code the build itself already has: no inline scripts, no JavaScript eval, nothing from other sites.
        "default-src 'self'", "script-src 'self' blob: 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
        "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
        `frame-ancestors ${[config.webOrigin, `http://127.0.0.1:${config.certPort}`, ...extraAncestors()].join(' ')}`,
      ].join('; '));
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    }
    next();
  });
  app.get('/vault.html', (_req, res) => {
    res.type('html').setHeader('Cache-Control', 'no-store');
    res.send(vaultPage(config.webOrigin));
  });
  // The vault service worker must control the whole games origin.
  app.get('/sw.js', (_req, res, next) => { res.setHeader('Service-Worker-Allowed', '/'); res.setHeader('Cache-Control', 'no-cache'); next(); });
  // Developer builds (DEV-003): checked uploads, served with the same headers as our own games. Nothing executes server-side.
  app.use('/dev', express.static(BUILDS_DIR, { maxAge: 0, index: false, dotfiles: 'deny', redirect: false }));
  app.get('/dev-placeholder.svg', (_req, res) => { res.type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240"><rect width="320" height="240" fill="#1c2230"/><text x="160" y="128" fill="#9aa4b2" font-family="system-ui" font-size="22" text-anchor="middle">Developer game</text></svg>'); });
  if (!existsSync(dist)) console.warn(`[games] build folder missing: ${dist} (run pnpm --filter @h5/games build)`);
  app.use(express.static(dist, { maxAge: config.isProd ? '1h' : 0, index: ['index.html'], dotfiles: 'deny', redirect: false }));
  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use((_req, res) => { res.status(404).type('text/plain').send('Not found'); });
  return app;
}
