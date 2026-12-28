// Stands in for Render: HTTPS for both addresses, the visitor's address in CF-Connecting-IP, and the games site served
// from games/dist with the headers in render.yaml.
import { createServer as http, request } from 'node:http';
import { createServer as https } from 'node:https';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const root = new URL('../../../', import.meta.url).pathname;
const { SITE_HOST, GAMES_HOST, TEST_DIR, APP_PORT = '10080' } = process.env;
const headers = [...readFileSync(`${root}render.yaml`, 'utf8').matchAll(/- \{ path: (\S+), name: ([\w-]+), value: "?(.+?)"? \}/g)].map((m) => m.slice(1));
if (headers.length < 7) throw new Error('could not read the headers in render.yaml');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm' };

function games(req, res) {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  for (const [at, name, value] of headers) if (at === '/*' || at === path) res.setHeader(name, value.replace('playjoyloop.onrender.com', SITE_HOST));
  const file = join(root, 'games/dist', path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('Not Found'); return; }
  res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(res);
}
function site(req, res) {
  const up = request({ host: '127.0.0.1', port: APP_PORT, method: req.method, path: req.url, headers: { ...req.headers, 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': `${req.headers['x-forwarded-for'] ?? ''}, 203.0.113.7`, 'x-forwarded-proto': 'https' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}
https({ cert: readFileSync(`${TEST_DIR}/edge.crt`), key: readFileSync(`${TEST_DIR}/edge.key`) }, (req, res) => (req.headers.host === GAMES_HOST ? games : site)(req, res)).listen(443, '127.0.0.1');
http((req, res) => res.writeHead(301, { location: `https://${req.headers.host}${req.url}` }).end()).listen(80, '127.0.0.1');
