// Checks a running hosted stack the way a visitor and the owner use it. Started by run.sh here and in infrastructure/render/test.
// The site's names must resolve to this machine (run.sh adds them to /etc/hosts).
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
const playwright = createRequire(new URL('../../../package.json', import.meta.url))('@playwright/test');

const { SITE_HOST, GAMES_HOST, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const site = `https://${SITE_HOST}`; const apiOrigin = process.env.API_ORIGIN ?? `https://api.${SITE_HOST}`; const api = `${apiOrigin}/api/v1`;
const engine = process.env.BROWSER ?? 'chromium';
const step = (name) => console.log(`  ok  ${name}`);
const totp = (secret) => {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(msg).digest(); const o = h.at(-1) & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

const browser = await playwright[engine].launch({
  args: engine === 'chromium' ? ['--ignore-certificate-errors'] : [], // also covers the service worker, which ignoreHTTPSErrors does not
  ...(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {}) });
try {
  const player = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await player.newPage();
  const problems = [];
  // Expected: "who am I" answers 401 before a guest exists, and Chrome notes that a framed game may not take focus by itself.
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401|focus-without-user-activation/.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));

  await page.goto(`http://${SITE_HOST}/`);
  assert.equal(new URL(page.url()).origin, site);
  await page.getByRole('link', { name: /^Glowworm/ }).first().waitFor();
  step('home page opens over HTTPS (http is redirected) and lists the games');

  const flags = await (await player.request.get(`${api}/flags`)).json();
  for (const f of ['ads', 'subscriptions', 'coins', 'item-shop', 'gifting', 'marketplace', 'carrier-billing', 'developer-portal', 'publisher-portal', 'phone-login']) assert.equal(flags[f], false, `${f} must be off`);
  step('payments, ads and the other unapproved features are off');

  await page.goto(`${site}/game/glowworm`);
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const src = await page.locator('iframe[title$="game"]').getAttribute('src');
  assert.equal(new URL(src).origin, `https://${GAMES_HOST}`);
  await page.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Play' }).click();
  await page.getByText('✓ Verified score').waitFor({ timeout: 25_000 });
  const cookie = (await player.cookies()).find((c) => c.name === 'h5_session');
  assert.ok(cookie?.secure && cookie.httpOnly && cookie.domain === new URL(apiOrigin).hostname);
  step('a guest plays a game from the separate games address and the score is verified');
  assert.deepEqual(problems, []);
  step('no browser errors');

  const first = await page.evaluate(async (base) => {
    const { code } = await (await fetch(`${base}/pads`, { method: 'POST', credentials: 'include', headers: { 'x-h5-client': 'web' } })).json();
    const stream = (await fetch(`${base}/pads/${code}/events`, { credentials: 'include' })).body.getReader();
    const late = new Promise((r) => setTimeout(() => r(null), 5000));
    const got = await Promise.race([stream.read(), late]);
    void stream.cancel();
    return got && new TextDecoder().decode(got.value);
  }, api);
  assert.match(first ?? '', /event: state/);
  step('live updates arrive at once through the web server');

  const email = `player${Date.now()}@example.test`;
  const reg = await player.request.post(`${api}/auth/register`, { headers: { 'x-h5-client': 'web' }, data: { email, password: 'a long enough password', username: `p${Date.now().toString(36)}`, birthYear: 1990 } });
  assert.equal(reg.status(), 201, await reg.text());
  const { messages } = await (await fetch('http://127.0.0.1:8025/api/v1/messages')).json();
  const mail = messages.find((m) => m.To[0].Address === email);
  assert.ok(mail, 'verification email was not delivered');
  const text = (await (await fetch(`http://127.0.0.1:8025/api/v1/message/${mail.ID}`)).json()).Text;
  const link = /https:\/\/\S+verify-email\S+/.exec(text)?.[0];
  assert.ok(link?.startsWith(`${site}/`), 'the email links to the public site');
  step('registering sends an email that links to the public site');

  const staff = await browser.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const post = (path, data) => staff.request.post(`${api}${path}`, { data });
  assert.equal((await post('/auth/login', { email: ADMIN_EMAIL, password: 'dev admin password' })).status(), 401);
  assert.equal((await post('/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).status(), 200);
  const locked = await staff.request.get(`${api}/admin/flags`);
  assert.equal((await locked.json()).error.code, 'mfa_required');
  const { secret } = await (await post('/me/mfa/setup', {})).json();
  assert.equal((await post('/me/mfa/enable', { code: totp(secret) })).status(), 200);
  assert.equal((await staff.request.get(`${api}/admin/flags`)).status(), 200);
  step('the admin signs in with the generated password, and admin tools open only after two-step sign-in is on');
} finally {
  await browser.close();
}
