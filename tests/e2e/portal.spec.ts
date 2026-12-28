import { test, expect, type Page, type FrameLocator, type APIRequestContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe.configure({ mode: 'serial' });

/** Admin API login that waits out the per-IP sign-in limit (20 a minute) instead of failing when earlier tests used it up. */
async function adminLogin(api: APIRequestContext): Promise<{ token: string }> {
  for (let i = 0; i < 4; i++) {
    const r = await api.post('/api/v1/auth/login', { data: { email: 'admin@example.test', password: 'dev admin password' } });
    if (r.status() !== 429) return r.json();
    await new Promise((res) => setTimeout(res, (Number(r.headers()['retry-after']) || 15) * 1000));
  }
  throw new Error('admin login stayed rate limited');
}

/** Signs in as the dev admin through the form, waiting out the per-address sign-in limit when a long run hits it. */
async function adminSignIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password').fill('dev admin password');
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Sign in' }).click();
    const limited = page.getByText('Too many requests, please slow down');
    await Promise.race([page.waitForURL(/\/profile/, { timeout: 15_000 }), limited.waitFor({ timeout: 15_000 })]).catch(() => undefined);
    if (!(await limited.isVisible())) break;
    await page.waitForTimeout(20_000);
  }
  await expect(page).toHaveURL(/\/profile/);
}

async function startGame(page: Page, slug: string, mode?: 'Ranked' | 'Daily challenge' | 'Practice'): Promise<FrameLocator> {
  await page.goto(`/game/${slug}`);
  if (mode) await page.getByRole('button', { name: mode, exact: true }).click();
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const frame = page.frameLocator('iframe[title$="game"]');
  return frame;
}

test('home shows original games, Smart Play and no fake metrics', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Play something great in seconds.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Featured' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Glowworm/ }).first()).toBeVisible();
  const body = await page.textContent('body');
  expect(body).not.toMatch(/\d+(\.\d+)?[kKmM]? (players|plays)/); // no invented play counts
  await page.getByRole('link', { name: '1 min', exact: true }).click();
  await expect(page).toHaveURL(/maxMinutes=1/);
  await expect(page.getByText('2 games')).toBeVisible();
});

test('typo-tolerant autocomplete navigates to the game', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Search games' }).fill('glowwrm');
  await page.getByRole('option', { name: 'Glowworm' }).click();
  await expect(page).toHaveURL(/\/game\/glowworm$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Glowworm' })).toBeVisible();
});

test('search text typed while the page is still loading is kept', async ({ page }) => {
  await page.route('**/_next/static/**/*.js', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await page.getByRole('combobox', { name: 'Search games' }).fill('glowwrm');
  await expect(page.getByRole('option', { name: 'Glowworm' })).toBeVisible({ timeout: 15_000 });
});

test('guest plays Glowworm; replay-verified score reaches the leaderboard', async ({ page }) => {
  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  // No input: the worm runs into the wall within a couple of seconds.
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Achievement unlocked: First Steps/)).toBeVisible();
  await page.getByRole('tab', { name: 'All time' }).click();
  await expect(page.getByRole('cell', { name: /\(you\)/ })).toBeVisible();
});

test('Sprint Sums: answer questions via the in-game keypad; score verified', async ({ page }) => {
  test.setTimeout(120_000);
  const frame = await startGame(page, 'sprint-sums', 'Practice');
  await frame.getByRole('button', { name: 'Start sprint' }).click();
  for (let i = 0; i < 5; i++) {
    const text = (await frame.locator('.q').textContent())!.replace(' = ?', '');
    const [a, op, b] = text.split(' ');
    const x = Number(a), y = Number(b);
    const ans = op === '+' ? x + y : op === '-' ? x - y : op === '×' ? x * y : x / y;
    for (const d of String(ans)) await frame.locator(`.pad button[data-k="${d}"]`).click();
    await frame.getByRole('button', { name: 'Submit answer' }).click();
    await page.waitForTimeout(300);
  }
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 75_000 });
  await expect(page.getByText('Practice run (not ranked).')).toBeVisible();
});

test('Pair Bloom is fully keyboard playable and hint marks run assisted', async ({ page }) => {
  const frame = await startGame(page, 'pair-bloom', 'Practice');
  await frame.getByRole('button', { name: 'Sprout · 12' }).click();
  await expect(frame.getByRole('button', { name: /Card 1: face down/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(frame.getByRole('button', { name: /Card 1: \d-petal/ })).toBeVisible();
  await frame.getByRole('button', { name: /Peek hint/ }).click();
  await expect(frame.getByText(/Assisted/)).toBeVisible();
});

test('daily challenge: first run ranked, then practice', async ({ page }) => {
  const frame = await startGame(page, 'glowworm', 'Daily challenge');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.goto('/daily');
  await expect(page.getByText(/1 of \d+ stamps today/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Practise again' })).toBeVisible();
});

test('register keeps guest progress; profile shows XP and achievements', async ({ page }) => {
  const frame = await startGame(page, 'glowworm', 'Practice');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.goto('/register');
  const id = Date.now().toString(36);
  await page.getByLabel('Email').fill(`e2e-${id}@example.test`);
  await page.getByLabel('Username').fill(`e2e_${id}`.slice(0, 20));
  await page.getByLabel('Year you were born').fill('1990');
  await page.getByLabel('Password').fill('a long test password');
  await expect(page.getByText('Your guest progress (scores, XP, favourites) will be kept.')).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByText(/Level \d/)).toBeVisible();
  await expect(page.getByText('🏅 First Steps')).toBeVisible();
});

test('the game frame is sandboxed on a separate origin', async ({ page }) => {
  await startGame(page, 'reflex-lab');
  const iframe = page.locator('iframe[title$="game"]');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
  const src = await iframe.getAttribute('src');
  expect(new URL(src!).origin).not.toBe(new URL(page.url()).origin);
  const frame = page.frames().find((f) => f.url().includes('/reflex-lab/'))!;
  await frame.waitForLoadState();
  const canReachParent = await frame.evaluate(() => { try { return typeof window.parent.document; } catch { return 'blocked'; } });
  expect(canReachParent).toBe('blocked');
});

test('A–Z directory and unknown routes', async ({ page }) => {
  await page.goto('/a-z');
  await page.getByRole('link', { name: 'Games starting with P' }).click();
  await expect(page.getByRole('link', { name: /^Pair Bloom/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Prism Breaker/ })).toBeVisible();
  const r = await page.goto('/game/does-not-exist');
  expect(r?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('SEO basics: canonical, JSON-LD, sitemap and robots', async ({ page, request }) => {
  await page.goto('/game/pair-bloom');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/game\/pair-bloom$/);
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(ld['@type']).toBe('VideoGame');
  const sm = await (await request.get('/sitemap.xml')).text();
  expect(sm).toContain('/game/glowworm');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /admin');
});

test('accessibility: no serious axe violations on key pages', async ({ page }) => {
  test.setTimeout(180_000);
  for (const path of ['/', '/games', '/game/pair-bloom', '/game/mine-meadow', '/game/stack-four', '/daily', '/quests', '/notifications', '/collections', '/collections/editors-picks', '/series/brain-gym', '/a-z', '/a-z/p', '/categories', '/leaderboards', '/profile', '/login', '/register', '/forgot-password', '/reset-password?token=x', '/help', '/support', '/guides', '/guides/mine-meadow', '/newsletter', '/press', '/friends', '/game/stack-four', '/events', '/season', '/tournaments', '/rankings', '/forums', '/forums/general', '/community', '/groups', '/upcoming', '/family', '/playlists', '/performance', '/premium', '/shop', '/privacy', '/parents', '/accessibility', '/guidelines', '/roadmap', '/admin', '/privacy-choices', '/security', '/developers', '/developers/inspector', '/developers/academy', '/jams', '/playtests', '/create', '/create/level', '/create/mini', '/creations', '/store', '/store/library', '/ar', '/hi/games', '/publishers', '/publishers/docs', '/educators', '/class', '/concierge', '/swipe', '/retro', '/yearbook', '/journey', '/replays', '/tv', '/kiosk', '/verify-email?token=x']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${path}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target}`), path).toEqual([]);
  }
});

test('admin console requires staff and changes are audited', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByText('Staff access only.')).toBeVisible();
  await adminSignIn(page);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Games', exact: true })).toBeVisible();
  await expect(page.getByText('published games')).toBeVisible();
});

test('forgotten password: email link resets the password and old one stops working', async ({ page, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const email = `reset${Date.now()}@example.test`;
  await page.goto('/register');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Username').fill(`rs${Date.now() % 1e8}`);
  await page.getByLabel('Year you were born').fill('1990');
  await page.getByLabel('Password').fill('my first password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.context().clearCookies();

  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.waitForLoadState('networkidle'); // wait for hydration so the form submits through the API
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If an account uses that email');

  // Read the email from the local outbox as an admin would.
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const box = await (await api.get('/api/v1/admin/outbox?limit=50', { headers: { Authorization: `Bearer ${admin.token}` } })).json();
  const mail = box.items.find((m: { to_addr: string }) => m.to_addr === email);
  const link = /http\S+token=[\w-]+/.exec(mail.body)![0];
  await api.dispose();

  await page.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await page.waitForLoadState('networkidle');
  await page.getByLabel('New password', { exact: true }).fill('my second password');
  await page.getByLabel('Repeat new password').fill('my second password');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('my first password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Email or password is incorrect')).toBeVisible();
  await page.getByLabel('Password').fill('my second password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
});

test('cloud save: progress from a finished run comes back on the next visit', async ({ page }) => {
  const frame = await startGame(page, 'reflex-lab', 'Practice');
  await expect(frame.getByRole('heading', { name: 'Reflex Lab' })).toBeVisible();
  await expect(frame.getByText('Your best:')).toHaveCount(0); // fresh guest: nothing saved yet
  await frame.getByRole('button', { name: 'Start' }).click();
  const panel = frame.locator('button.panel');
  for (let round = 0; round < 5; round++) {
    await expect(panel).toHaveClass(/\bgo\b/, { timeout: 8000 });
    await page.waitForTimeout(180); // react like a person: taps under 100 ms are rejected as impossible
    await panel.click();
    if (round < 4) { await expect(panel).toContainText('Tap for the next round'); await panel.click(); }
  }
  await expect(page.getByText(/Checked score|Personal score/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('save-status')).toHaveText('Progress saved', { timeout: 5000 });

  await page.reload();
  const again = await startGame(page, 'reflex-lab', 'Practice');
  await expect(again.getByText(/Your best: \d+ · Played 1 time$/)).toBeVisible();
});

test('challenge link: a friend plays the same round and appears on the challenge board', async ({ page, browser }) => {
  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  await page.getByRole('button', { name: 'Challenge a friend' }).click();
  const link = await page.getByTestId('challenge-link').getAttribute('href');
  expect(link).toMatch(/\/challenge\/[a-z2-9]{10}$/);

  const friend = await browser.newContext();
  const fp = await friend.newPage();
  await fp.goto(new URL(link!).pathname);
  await expect(fp.getByRole('heading', { level: 1 })).toContainText(/challenges you: beat \d+ in Glowworm/);
  await expect(fp.getByText('No one has tried yet. Be the first!')).toBeVisible();
  await expect(fp.getByRole('group', { name: 'Play mode' })).toHaveCount(0);
  await fp.getByRole('button', { name: '▶ Play now' }).click();
  const ff = fp.frameLocator('iframe[title$="game"]');
  await expect(ff.getByText('Friend challenge')).toBeVisible();
  await ff.getByRole('button', { name: 'Play' }).click();
  // SOC-011: the challenger's verified run races alongside as a ghost, shown in the HUD.
  await expect(ff.getByText(/^Score \d+ · Orbs \d+ · .+: \d+$/)).toBeVisible();
  await expect(fp.getByText(/Challenge score to beat|You beat the challenge/)).toBeVisible({ timeout: 20_000 });
  await expect(fp.locator('.lb li', { hasText: '(you)' })).toBeVisible();
  await friend.close();
});

test('player controls: inspector, mute, pause, reduced motion, fullscreen and portrait layout', async ({ page }) => {
  // Reduced motion and muted preferences are saved, survive a reload and reach the game in HOST_INIT.
  await page.goto('/');
  await page.getByRole('button', { name: 'Display and accessibility settings' }).click();
  await page.getByLabel(/^Reduce motion/).check();
  await page.getByLabel(/^Larger text/).check();
  await page.getByLabel(/^Lite Mode/).check();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
  await expect(page.locator('html')).toHaveAttribute('data-lite', 'on');

  // Prism Breaker waits for a launch, so the run stays open while the controls are exercised.
  await page.goto('/game/prism-breaker?inspector');
  await expect(page.locator('.player.portrait')).toBeVisible();
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const frame = page.frameLocator('iframe[title$="game"]');
  await expect(frame.getByRole('button', { name: 'Play' })).toBeVisible();
  const log = page.getByRole('log');
  await expect(log).toContainText('HOST_INIT');
  await expect(log).toContainText('"reducedMotion":true');
  await expect(log).toContainText('GAME_READY');
  await frame.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Mute game' }).click();
  await expect(page.getByRole('button', { name: 'Unmute game' })).toHaveAttribute('aria-pressed', 'true');
  await expect(log).toContainText('HOST_SETTINGS');
  await page.getByRole('button', { name: 'Pause game' }).click();
  await expect(frame.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(log).toContainText('GAME_PAUSE');
  await frame.getByRole('button', { name: 'Resume' }).click();
  await expect(log).toContainText('GAME_RESUME');
  // Switching tabs pauses the game by itself.
  const game = page.frames().find((f) => f.url().includes('/prism-breaker/'))!;
  await game.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(frame.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await frame.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Fullscreen' }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.evaluate(() => document.exitFullscreen());

  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('h5prefs'));
});

test('a game that never loads shows a timeout, retry and a safe alternative', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route(/:4100\/reflex-lab\/game\.js/, (r) => r.abort());
  await page.goto('/game/reflex-lab');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  await expect(page.getByText('The game is taking too long to load.')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute(/:4100\/reflex-lab\/game\.js/);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Start' })).toBeVisible({ timeout: 15_000 });
  await page.goto('/surprise');
  await expect(page).toHaveURL(/\/game\/[a-z0-9-]+$/);
});

test('leaving mid-game asks first', async ({ page }) => {
  // Prism Breaker stays in play until the ball is launched, so the run is still open when we try to leave.
  await page.goto('/game/prism-breaker');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const frame = page.frameLocator('iframe[title$="game"]');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('Score 0')).toBeVisible();
  await page.getByRole('button', { name: 'Mute game' }).click(); // a click on the page itself (browsers need one before warning)
  let warned = false;
  page.once('dialog', async (d) => { warned = d.type() === 'beforeunload'; await d.dismiss(); });
  await page.close({ runBeforeUnload: true }).catch(() => undefined);
  await expect.poll(() => warned).toBe(true);
});

test('fatal GAME_ERROR from the game opens the error panel', async ({ page }) => {
  const started = page.waitForResponse((r) => r.url().endsWith('/api/v1/game-sessions') && r.request().method() === 'POST');
  await page.goto('/game/pair-bloom');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const { nonce } = await (await started).json();
  await expect(page.frameLocator('iframe[title$="game"]').getByRole('heading', { name: 'Pair Bloom' })).toBeVisible();
  const game = page.frames().find((f) => f.url().includes('/pair-bloom/'))!;
  await game.evaluate((n) => window.parent.postMessage({ protocol: 'h5p', v: 1, nonce: n, seq: 100000, type: 'GAME_ERROR', payload: { code: 'webgl_lost', message: 'Graphics context lost', fatal: true } }, '*'), nonce);
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toBeVisible();
  await expect(page.getByText('The game reported a problem (webgl_lost).')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Play something else' })).toBeVisible();
});

test('per-game reset, recent searches, PWA manifest and site pages', async ({ page, request }) => {
  await page.goto('/game/sprint-sums');
  await page.getByRole('button', { name: 'Reset my progress in this game' }).click();
  await expect(page.getByText(/clears your saved progress and personal best for/)).toBeVisible();
  await page.getByRole('button', { name: 'Yes, reset Sprint Sums' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Your progress in Sprint Sums was reset.' })).toBeVisible();

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('combobox', { name: 'Search games' }).fill('prism');
  await page.getByRole('combobox', { name: 'Search games' }).press('Enter');
  await expect(page).toHaveURL(/\/search\?q=prism/);
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Search games' }).click();
  await expect(page.getByRole('option', { name: 'prism' })).toBeVisible(); // recent search, kept on this device

  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: expect.stringContaining('Joyloop'), display: 'standalone' });
  expect((await request.get('/icon.svg')).status()).toBe(200);
  for (const [path, heading] of [['/parents', 'For parents and guardians'], ['/guidelines', 'Community guidelines'], ['/roadmap', 'Public roadmap'], ['/accessibility', 'Accessibility']] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await expect(page.getByText(/axe accessibility rules for WCAG 2\.2/)).toBeVisible();
  await expect(page.getByText(/not yet completed an independent accessibility audit/)).toBeVisible();
});

test('admin can hide a homepage section, add a category and change badge rules', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password').fill('dev admin password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Site configuration' })).toBeVisible();
  await page.getByRole('button', { name: /^Hide section Studio originals/ }).click();
  await expect(page.getByText('Write a reason for the change first')).toBeVisible();
  await page.getByLabel('Reason for changes').fill('E2E check');
  await page.getByRole('button', { name: /^Hide section Studio originals/ }).click();
  await expect(page.getByRole('button', { name: /^Show section Studio originals/ })).toBeVisible();
  await page.getByRole('button', { name: /^Show section Studio originals/ }).click();
  await expect(page.getByRole('button', { name: /^Hide section Studio originals/ })).toBeVisible();
  const name = `Cosy ${Date.now() % 100000}`;
  await page.getByLabel('New category name').fill(name);
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toHaveCount(0);
  await page.getByLabel('“Trending” needs plays in 7 days').fill('100');
  await page.getByRole('button', { name: 'Save badge rules' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Badge rules: saved.' })).toBeVisible();
});

test('engagement: notification bell, inbox, quests, streak and the weekly challenge', async ({ page }) => {
  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  const bell = page.getByTestId('bell');
  await expect(bell).toHaveAccessibleName(/unread/, { timeout: 10_000 });
  await bell.click();
  await expect(page).toHaveURL(/\/notifications/);
  await expect(page.getByTestId('inbox')).toContainText('Achievement unlocked');
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByText('0 unread')).toBeVisible();
  await expect(bell).toHaveAccessibleName('Notifications');
  await page.getByLabel('When I unlock an achievement').uncheck();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await expect(page.getByText(/Create an account.*to get optional email summaries/)).toBeVisible();

  await page.goto('/quests');
  await expect(page.getByTestId('streak')).toContainText('1 day in a row');
  await expect(page.getByTestId('featured-achievement')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Today · / })).toBeVisible();
  await expect(page.getByRole('progressbar').first()).toBeVisible();
  const weekly = page.getByTestId('event-weekly');
  await expect(weekly).toBeVisible();
  await weekly.getByRole('link', { name: 'Play the weekly challenge' }).click();
  await expect(page.getByRole('button', { name: 'Weekly challenge', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  await expect(page.locator('.player-bar').getByText('Weekly challenge')).toBeVisible({ timeout: 15_000 });
});

test('invites: a registered player gets a link; the invite is noted on sign-up', async ({ page }) => {
  const n = Date.now() % 1_000_000;
  await page.goto('/register');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(`inviter${n}@example.com`);
  await page.getByLabel('Username').fill(`inviter${n}`);
  await page.getByLabel('Year you were born').fill('1990');
  await page.getByLabel('Password').fill('inviter password 123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/quests');
  const box = page.getByTestId('referral');
  await expect(box).toBeVisible();
  const path = (await box.locator('code').textContent())!;
  expect(path).toMatch(/^\/register\?ref=[a-z2-9]{8}$/);
  const ctx = await page.context().browser()!.newContext();
  const friend = await ctx.newPage();
  await friend.goto(path);
  await expect(friend.getByTestId('invite-note')).toBeVisible();
  await ctx.close();
});

test('admin can tune reward rules and read the reward ledger', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password').fill('dev admin password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/admin');
  await expect(page.getByTestId('reward-rules')).toBeVisible();
  await page.getByLabel('Reason for changes').fill('E2E reward check');
  await page.getByLabel('Daily visit XP').fill('5');
  await page.getByRole('button', { name: 'Save reward rules' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Reward rules: saved.' })).toBeVisible();
  await expect(page.getByTestId('ledger')).toBeVisible();
  await expect(page.getByTestId('ledger').getByRole('cell', { name: 'visit' }).first()).toBeVisible();
});

test('discovery: screenshots, update notes, rating after playing, picks for you, collections and filters', async ({ page }) => {
  await page.goto('/game/reflex-lab');
  await expect(page.getByRole('heading', { name: 'Screenshots', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /Reflex Lab screenshot 1 of 2/ })).toBeVisible();
  await expect(page.getByTestId('updates')).toContainText('Version 1.0');
  await expect(page.getByRole('link', { name: 'Joyloop Brain Gym' })).toBeVisible();
  await page.getByRole('button', { name: '👍 Like' }).click();
  await expect(page.getByTestId('rate').getByRole('status')).toContainText('Finish a game first');

  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '👍 Like' }).click();
  await expect(page.getByTestId('rate').getByRole('status')).toHaveText('Thanks for rating.');
  await expect(page.getByRole('button', { name: '👍 Like' })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/');
  const forYou = page.getByTestId('for-you');
  await expect(forYou).toBeVisible();
  await expect(forYou).toContainText('Because you played Glowworm');
  await expect(page.getByTestId('device-rail')).toContainText('Great on this device (computer)');
  await expect(page.getByRole('region', { name: "Editor's picks" })).toBeVisible();

  await page.goto('/profile?tab=privacy');
  await page.getByLabel('Suggest games based on what I play here').uncheck();
  await expect(page.getByTestId('personalisation').getByRole('status')).toContainText('Personal picks are off');
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('for-you')).toHaveCount(0);

  await page.goto('/collections');
  await page.getByRole('link', { name: 'Coffee break' }).click();
  await expect(page.getByRole('heading', { name: 'Coffee break' })).toBeVisible();
  await expect(page.getByText('Five rounds, about a minute.')).toBeVisible();

  await page.goto('/games?players=multi');
  await expect(page.getByRole('link', { name: /^Stack Four/ }).first()).toBeVisible(); // DIS-019: two-player games
  await expect(page.getByRole('link', { name: /^Glowworm/ })).toHaveCount(0);
  await page.goto('/games?ageMax=7&series=brain-gym');
  await expect(page.locator('.game-card')).toHaveCount(7); // Brain Gym: 5 Phase 3 games + Number Garden and Word Weave
});

test('admin banner appears on the home page and can be removed', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password').fill('dev admin password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/admin');
  const title = `Weekend event ${Date.now() % 100000}`;
  await page.getByLabel('Reason for discovery changes').fill('E2E banner');
  await page.getByLabel('Banner title').fill(title);
  await page.getByLabel('Link (site path)').fill('/quests');
  await page.getByRole('button', { name: 'Add banner' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'New banner: saved.' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Announcements' })).toContainText(title);
  await page.goto('/admin');
  await page.getByLabel('Reason for discovery changes').fill('E2E cleanup');
  await page.getByRole('button', { name: `Delete banner ${title}` }).click();
  await expect(page.getByRole('status').filter({ hasText: `Deleted ${title}: saved.` })).toBeVisible();
});

test('age gate: under-13s are kindly turned away and can keep playing as guests', async ({ page }) => {
  await page.goto('/register');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(`kid${Date.now() % 1e6}@example.com`);
  await page.getByLabel('Username').fill(`kid${Date.now() % 1e6}`);
  await page.getByLabel('Year you were born').fill(String(new Date().getUTCFullYear() - 9));
  await page.getByLabel('Password').fill('kid password 1234');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('too-young')).toContainText('You can keep playing every game as a guest');
  await page.getByRole('link', { name: 'Keep playing' }).click();
  await expect(page).toHaveURL(/\/games/);
});

test('account settings, email confirmation and two-step sign-in', async ({ page }) => {
  const n = Date.now() % 1_000_000;
  const email = `mfa${n}@example.com`;
  await page.goto('/register');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Username').fill(`mfa${n}`);
  await page.getByLabel('Year you were born').fill('1992');
  await page.getByLabel('Password').fill('mfa password 12345');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/profile?tab=privacy');
  const settings = page.getByTestId('account-settings');
  await expect(settings).toContainText('Not confirmed yet');
  await settings.getByRole('radio', { name: 'fox' }).click();
  await expect(settings.getByRole('status')).toHaveText('Avatar saved.');
  await expect(settings.getByRole('radio', { name: 'fox' })).toHaveAttribute('aria-checked', 'true');

  // Confirm the email using the link from the outbox (local development mail).
  const admin = await page.context().browser()!.newContext();
  const ap = await admin.newPage();
  await ap.goto('/login'); await ap.waitForLoadState('networkidle');
  await ap.getByLabel('Email').fill('admin@example.test'); await ap.getByLabel('Password').fill('dev admin password');
  await ap.getByRole('button', { name: 'Sign in' }).click(); await expect(ap).toHaveURL(/\/profile/);
  const outbox = await ap.request.get('http://localhost:4000/api/v1/admin/outbox?limit=50');
  const mail = (await outbox.json()).items.find((m: { to_addr: string; template: string }) => m.to_addr === email && m.template === 'verify_email');
  const link = (mail.body as string).match(/(\/verify-email\?token=[A-Za-z0-9_-]+)/)![1]!;
  await admin.close();
  await page.goto(link);
  await page.getByRole('button', { name: 'Confirm my email' }).click();
  await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();

  // Two-step sign-in with a real TOTP computed from the shown key.
  await page.goto('/profile?tab=privacy');
  await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  const secret = (await page.getByTestId('mfa-secret').textContent())!.trim();
  const { createHmac } = await import('node:crypto');
  const totp = (offset = 0) => {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const bytes: number[] = [];
    for (const c of secret) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { bytes.push((v >>> (bits - 8)) & 255); bits -= 8; } }
    const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
    const h = createHmac('sha1', Buffer.from(bytes)).update(msg).digest(); const o = h[h.length - 1]! & 15;
    return String((((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1_000_000).padStart(6, '0');
  };
  await page.getByLabel('6-digit code').fill(totp());
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  await page.context().clearCookies();
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('mfa password 12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step sign-in' })).toBeVisible();
  await page.getByLabel('Code').fill(totp(1));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
});

test('privacy choices, security reports and a nonce-based CSP', async ({ page, request }) => {
  const res = await request.get('/');
  const csp = res.headers()['content-security-policy']!;
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  const again = (await request.get('/')).headers()['content-security-policy']!;
  expect(again).not.toBe(csp); // fresh nonce per response
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  await page.goto('/privacy-choices');
  await expect(page.getByLabel(/Help us improve/)).not.toBeChecked();
  await page.getByLabel(/Help us improve/).check();
  await expect(page.getByRole('status')).toHaveText('Your choices are saved.');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('h5consent')!))).toEqual({ analytics: true, marketing: false, ads: false });
  await page.goto('/security');
  await page.getByLabel('Summary').fill('Test report from E2E');
  await page.getByLabel('Steps to reproduce and impact').fill('This is an automated test report with enough detail to pass validation.');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('status')).toContainText('We read every report');
  const txt = await request.get('/.well-known/security.txt');
  expect(await txt.text()).toMatch(/^Contact: .*\/security$/m);
  expect(errors).toEqual([]);
});

test('Pair Bloom cards come from the server; sizes have their own boards; theatre mode and the Back button guard', async ({ page }) => {
  const frame = await startGame(page, 'pair-bloom', 'Ranked');
  await frame.getByRole('button', { name: 'Sprout · 12' }).click();
  const reveal = page.waitForResponse((r) => r.url().includes('/reveal') && r.request().method() === 'POST');
  await page.keyboard.press('Enter');
  expect((await reveal).status()).toBe(200);
  await expect(frame.getByRole('button', { name: /Card 1: \d-petal/ })).toBeVisible();
  await page.getByRole('tab', { name: 'This week' }).click();
  await expect(page.getByRole('group', { name: 'Variant' }).getByRole('button', { name: 'Garden' })).toBeVisible();
  await page.getByRole('button', { name: 'Theatre mode' }).click();
  await expect(page.getByRole('region', { name: 'Pair Bloom in theatre mode' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Pair Bloom in theatre mode' })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('alertdialog', { name: 'Leave the game?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep playing' }).click();
  await expect(page).toHaveURL(/\/game\/pair-bloom/);
});

test('controls: left-handed layout and key remapping reach the game', async ({ page }) => {
  const frame = await startGame(page, 'prism-breaker', 'Practice');
  await frame.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Controls' }).click();
  await page.getByLabel(/Left-handed layout/).check();
  await expect(frame.locator('html')).toHaveAttribute('data-hand', 'left');
  await page.getByRole('button', { name: /^Remap Left/ }).click();
  await page.keyboard.press('j');
  await expect(page.getByRole('button', { name: 'Remap Left, currently J' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('h5controls') ?? '{}').keys)).toEqual({ j: 'ArrowLeft' });
});

test('save slots: choose a slot and download a backup', async ({ page }) => {
  await page.goto('/game/glowworm');
  await page.getByRole('button', { name: 'Save slots and backups' }).click();
  await page.getByRole('radio', { name: /Slot 2/ }).check();
  await expect(page.getByText('Slot 2 will load the next time you start Glowworm.')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download my saves' }).click();
  expect((await download).suggestedFilename()).toBe('joyloop-glowworm-saves.json');
});

test('admin score integrity: review queue, hint penalties and board reset are available to admins', async ({ page }) => {
  await adminSignIn(page);
  await expect(page.getByRole('heading', { name: 'Scores that did not count' })).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Score integrity' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Appeals \(\d+ open\)/ })).toBeVisible();
  await page.getByLabel('When a hint is used').selectOption('penalty');
  await page.getByLabel('Points per hint').fill('25');
  await page.getByRole('button', { name: 'Save hint policy' }).click();
  await expect(page.getByText('Write a reason first (at least 3 characters).')).toBeVisible();
  await page.getByLabel(/^Reason \(shown in the audit log/).fill('e2e check');
  await page.getByRole('button', { name: 'Save hint policy' }).click();
  await expect(page.getByText('Hint policy: done.')).toBeVisible();
  await page.getByLabel('When a hint is used').selectOption('unranked');
  await page.getByRole('button', { name: 'Save hint policy' }).click();
  await expect(page.getByText('Hint policy: done.')).toBeVisible();
});

test('new originals: Mine Meadow (server-revealed), Orchard Merge and Stack Four play in the portal', async ({ page }) => {
  let frame = await startGame(page, 'mine-meadow', 'Practice');
  await frame.getByRole('button', { name: 'Small · 9×9' }).click();
  const reveal = page.waitForResponse((r) => r.url().includes('/reveal'));
  await frame.getByRole('button', { name: 'Row 5, column 5: unopened' }).click();
  expect((await reveal).status()).toBe(200);
  await expect(frame.getByRole('button', { name: /Row 5, column 5: (clear|\d thistles? nearby)/ })).toBeVisible();
  await frame.getByRole('button', { name: /: unopened/ }).first().press('f');
  await expect(frame.getByRole('button', { name: /: marked/ })).toHaveCount(1);

  frame = await startGame(page, 'orchard-merge', 'Practice');
  await frame.getByRole('button', { name: 'Plant the orchard' }).click();
  await expect(frame.getByRole('grid', { name: 'Orchard, 5 by 5' })).toBeVisible();
  for (const k of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown']) await page.keyboard.press(k);
  await expect(frame.getByText(/Score \d+ · Best:/)).toBeVisible();

  frame = await startGame(page, 'stack-four', 'Practice');
  await frame.getByRole('button', { name: 'Easy computer' }).click();
  await frame.getByRole('button', { name: 'Column 4: 6 spaces left' }).click();
  await expect(frame.getByRole('button', { name: 'Column 4: 5 spaces left' }).or(frame.getByRole('button', { name: 'Column 4: 4 spaces left' }))).toBeVisible();
  await expect(frame.getByText('Easy · Your turn')).toBeVisible();
});

test('phase 4 originals: all seven new games start and respond to play in the portal', async ({ page }) => {
  let frame = await startGame(page, 'number-garden', 'Practice');
  await frame.getByRole('button', { name: 'Gentle garden' }).click();
  const empty = frame.getByRole('gridcell', { name: /: empty$/ }).first();
  const label = await empty.getAttribute('aria-label');
  await empty.click();
  await frame.getByRole('button', { name: 'Plant 5' }).click();
  await expect(frame.getByRole('gridcell', { name: new RegExp(`^${label!.replace(': empty', ': 5')}`) })).toBeVisible();

  frame = await startGame(page, 'word-weave', 'Practice');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(frame.getByText('Score 0 · Turn 1 of 15')).toBeVisible();
  await frame.getByRole('button', { name: 'Shuffle (uses a turn)' }).click();
  await expect(frame.getByText('Score 0 · Turn 2 of 15')).toBeVisible();

  frame = await startGame(page, 'pop-drift', 'Practice');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(frame.getByText('Score 0 · 120 bubbles')).toBeVisible();

  frame = await startGame(page, 'trail-runner', 'Practice');
  await frame.getByRole('button', { name: 'Run' }).click();
  await expect(frame.getByText(/^Score [1-9]\d*/)).toBeVisible();

  frame = await startGame(page, 'lane-dodge', 'Practice');
  await frame.getByRole('button', { name: 'Drive' }).click();
  await expect(frame.getByText(/^Score [1-9]\d*/)).toBeVisible();

  frame = await startGame(page, 'cross-and-ring', 'Practice');
  await frame.getByRole('button', { name: 'Easy' }).click();
  await frame.getByRole('button', { name: 'centre: empty' }).click();
  await expect(frame.getByRole('button', { name: 'centre: cross' })).toBeVisible();

  frame = await startGame(page, 'tower-tactics', 'Practice');
  await frame.getByRole('button', { name: 'Easy computer' }).click();
  await frame.locator('button.can').first().click();
  await expect(frame.getByText(/^You [2-9]/)).toBeVisible();
});

test('offline: the portal shows an offline page and a vaulted game plays without a connection', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit in Playwright does not run service workers on http://localhost reliably');
  await page.goto('/game/orchard-merge');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.getByRole('link', { name: 'Save for offline' }).click();
  await expect(page).toHaveURL(/\/game\/orchard-merge\?vault=saved/);
  await expect(page.getByText('Saved for offline play.')).toBeVisible();
  await page.goto('/offline');
  if (browserName === 'firefox') {
    // Playwright's offline emulation in Firefox also blocks service-worker cache responses, so it cannot simulate
    // a real offline visit. Check instead that everything an offline visit needs is in the caches.
    expect(await page.evaluate(async () => !!(await caches.match('/offline')))).toBe(true);
    await page.goto('http://localhost:4100/orchard-merge/thumb.svg');
    expect(await page.evaluate(async () => Promise.all(['index.html', 'game.js', 'thumb.svg'].map(async (f) => !!(await caches.match(`/orchard-merge/${f}`)))))).toEqual([true, true, true]);
    return;
  }
  await context.setOffline(true);
  try {
    await page.goto('/a-z/q').catch(() => undefined); // never visited, so the offline page is served
    await expect(page.getByRole('heading', { name: "You're offline" })).toBeVisible();
    await page.getByRole('link', { name: '▶ Play Orchard Merge offline' }).click();
    await expect(page.getByRole('heading', { name: 'Orchard Merge' })).toBeVisible();
    await page.getByRole('button', { name: 'Plant the orchard' }).click();
    await expect(page.getByRole('grid', { name: 'Orchard, 5 by 5' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('the vault page only returns to the portal', async ({ page }) => {
  await page.goto('http://localhost:4100/vault.html?add=glowworm&return=' + encodeURIComponent('https://evil.example/steal'));
  await expect(page).toHaveURL(/localhost:3000\/offline/);
});

test('analytics: nothing is sent without consent; after opting in, events and game loads reach the admin dashboard', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/v1/events')) sent.push(r.postData() ?? ''); });
  await page.goto('/games');
  await page.goto('/game/glowworm');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  await expect(page.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Play' })).toBeVisible();
  await page.waitForTimeout(4500);
  expect(sent).toEqual([]);
  await page.goto('/privacy-choices');
  await page.getByLabel(/Help us improve/).check();
  await expect(page.getByRole('status')).toHaveText('Your choices are saved.');
  const posted = page.waitForRequest((r) => r.url().endsWith('/api/v1/events'), { timeout: 15_000 });
  await page.goto('/games');
  await page.goto('/collections');
  const body = JSON.parse((await posted).postData()!);
  expect(body.events.map((e: { name: string }) => e.name)).toContain('page_view');
  expect(JSON.stringify(body)).not.toMatch(/@|email/);

  await adminSignIn(page);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Game load success/ })).toContainText(/\d+(\.\d)?% of \d+ loads/);
  await page.getByLabel('Reason for experiment changes').fill('e2e experiment');
  const key = `e2e-${Date.now().toString(36)}`;
  await page.getByLabel('Key', { exact: true }).fill(key);
  await page.getByLabel('What changes').fill('Test variant');
  await page.getByRole('button', { name: 'Create experiment' }).click();
  await expect(page.getByText('New experiment: done.')).toBeVisible();
  await expect(page.getByRole('cell', { name: new RegExp(key) })).toBeVisible();
});

test('support: a guest files a structured bug report, staff reply from admin, and the guest sees the reply', async ({ page, browser }) => {
  const subject = `E2E bug ${Date.now().toString(36)}`;
  await page.goto('/game/glowworm');
  await page.getByRole('button', { name: '⚑ Report a problem' }).click();
  await page.getByRole('link', { name: 'Contact support' }).click();
  await expect(page).toHaveURL(/\/support\?game=glowworm/);
  await expect(page.getByLabel('Game (optional)')).toHaveValue('glowworm');
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('What did you do? (steps)').fill('Played for a minute and paused');
  await page.getByLabel('What happened instead?').fill('The pause menu stayed open');
  await page.getByLabel('Anything else?').fill('Happens every time.');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText('Your request is in');
  await expect(page.getByRole('button', { name: subject })).toBeVisible();

  const staff = await browser.newContext();
  const admin = await staff.newPage();
  await adminSignIn(admin);
  await admin.goto('/admin');
  await admin.getByRole('button', { name: subject }).click();
  await expect(admin.getByRole('definition').filter({ hasText: 'The pause menu stayed open' })).toBeVisible();
  await expect(admin.getByLabel('Bug report')).toContainText(/\d+x\d+/);
  await admin.getByLabel('Reply to the player (they get a notification)').fill('Thanks, we can reproduce this.');
  await admin.getByRole('button', { name: 'Send reply' }).click();
  await expect(admin.getByText('Reply sent: done.')).toBeVisible();
  await staff.close();

  await page.reload();
  await page.getByRole('button', { name: subject }).click();
  await expect(page.getByRole('list', { name: 'Conversation' })).toContainText('Thanks, we can reproduce this.');
  await expect(page.getByText(/We replied/)).toBeVisible();
});

test('admin tools: export a CSV, restore from the trash, and see settings history', async ({ page }) => {
  await adminSignIn(page);
  const slug = `e2e-trash-${Date.now().toString(36)}`;
  const H = { 'x-h5-client': 'web', 'content-type': 'application/json' };
  expect((await page.request.post('http://localhost:4000/api/v1/admin/collections', { headers: H, data: { slug, title: `Trash ${slug}`, reason: 'e2e trash' } })).status()).toBe(201);
  expect((await page.request.delete(`http://localhost:4000/api/v1/admin/collections/${slug}`, { headers: H, data: { reason: 'e2e delete' } })).status()).toBe(204);

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Bulk changes, exports and history' })).toBeVisible();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Games' }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^joyloop-games-.*\.csv$/);
  const text = (await (await file.createReadStream()).toArray()).join('');
  expect(text).toContain('slug,title,status');

  await page.getByRole('button', { name: `Restore Trash ${slug}` }).click();
  await expect(page.getByText('Write a reason first')).toBeVisible();
  await page.getByLabel('Reason (recorded in the audit log)').fill('restore in e2e');
  await page.getByRole('button', { name: `Restore Trash ${slug}` }).click();
  await expect(page.getByText(`Restored Trash ${slug}: done.`)).toBeVisible();
  await expect(page.getByRole('button', { name: `Restore Trash ${slug}` })).toHaveCount(0);
  expect((await page.request.get(`http://localhost:4000/api/v1/collections/${slug}`)).status()).toBe(200);

  await expect(page.getByRole('cell', { name: /\(current\)/ })).toBeVisible();
  await page.getByLabel('Setting', { exact: true }).selectOption('rewards');
  await expect(page.getByRole('cell', { name: /sessionXp/ }).first()).toBeVisible();
});

test('admin users: suspend a player from the console; they see why at sign-in; lift it', async ({ page, browser }) => {
  const id = Date.now().toString(36);
  const email = `e2e-sus-${id}@example.test`;
  const player = await browser.newContext();
  const pp = await player.newPage();
  await pp.goto('/register');
  await pp.getByLabel('Email').fill(email);
  await pp.getByLabel('Username').fill(`sus_${id}`.slice(0, 20));
  await pp.getByLabel('Year you were born').fill('1990');
  await pp.getByLabel('Password').fill('a long test password');
  await pp.getByRole('button', { name: 'Create account' }).click();
  await expect(pp).toHaveURL(/\/profile/);

  await adminSignIn(page);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Health' })).toBeVisible();
  await page.getByLabel('Username, name or email').fill(email);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: `sus_${id}`.slice(0, 20) }).click();
  await page.getByLabel('Reason (audit log; shown to the player when suspending)').fill('spam in display name');
  await page.getByLabel(/^Account sus_/).getByRole('button', { name: 'Suspend', exact: true }).click();
  await expect(page.getByText('Suspended: done.')).toBeVisible();
  await expect(page.getByText(/Suspended until .*: spam in display name/)).toBeVisible();

  await pp.goto('/login');
  await pp.getByLabel('Email').fill(email);
  await pp.getByLabel('Password').fill('a long test password');
  await pp.getByRole('button', { name: 'Sign in' }).click();
  await expect(pp.locator('p[role=alert]')).toContainText(/suspended until .*spam in display name/);

  await page.getByRole('button', { name: 'Lift suspension' }).click();
  await expect(page.getByText('Restored: done.')).toBeVisible();
  await pp.getByRole('button', { name: 'Sign in' }).click();
  await expect(pp).toHaveURL(/\/profile/);
  await player.close();
});

test('guides and newsletter: a game links to its guide; signup needs consent and age; bad unsubscribe links are explained', async ({ page }) => {
  await page.goto('/game/stack-four');
  await page.getByRole('link', { name: /How to play Stack Four/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stack Four: beating the computer' })).toBeVisible();
  const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent() ?? '{}');
  expect(ld).toMatchObject({ '@type': 'Article', headline: 'Stack Four: beating the computer' });
  await page.getByRole('link', { name: 'Game guides' }).first().click();
  await expect(page.getByRole('link', { name: /Mine Meadow: deduction guide/ })).toBeVisible();

  await page.goto('/newsletter');
  await page.getByLabel('Email').fill(`e2e-news-${Date.now().toString(36)}@example.test`);
  const subscribe = page.getByRole('button', { name: 'Subscribe' });
  await expect(subscribe).toBeDisabled();
  await page.getByLabel(/Send me the Joyloop newsletter/).check();
  await expect(subscribe).toBeDisabled();
  await page.getByLabel('I am 16 or older.').check();
  await subscribe.click();
  await expect(page.getByRole('status')).toHaveText('Check your inbox for a confirmation link.');
  await page.goto(`/newsletter?unsubscribe=${'a'.repeat(43)}`);
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(page.locator('p[role=alert]')).toHaveText('This unsubscribe link is not valid.');
});

test('press kit and code of conduct: only true facts, every original listed, conduct rules with appeals', async ({ page, request }) => {
  await page.goto('/press');
  await expect(page.getByRole('heading', { level: 1, name: 'Press kit' })).toBeVisible();
  const api = await (await request.get('http://localhost:4000/api/v1/games?limit=100')).json();
  const originals = api.items.filter((g: { source: string }) => g.source === 'original');
  await expect(page.getByRole('heading', { name: `The games (${originals.length})` })).toBeVisible();
  for (const g of originals) await expect(page.getByRole('link', { name: g.title, exact: true })).toBeVisible();
  await expect(page.getByText(/working name while trademark checks/)).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/million|award|#1|best-rated/i);
  await page.goto('/guidelines');
  for (const h of ['Play fair', 'Be kind', 'Keep it safe', 'What happens if rules are broken', 'Appeals']) await expect(page.getByRole('heading', { name: h })).toBeVisible();
});

async function registerIn(page: Page, tag: string, birthYear = 1990) {
  const id = `${tag}${Date.now().toString(36)}`.slice(0, 20);
  await page.goto('/register');
  await page.getByLabel('Email').fill(`${id}@example.test`);
  await page.getByLabel('Username').fill(id);
  await page.getByLabel('Year you were born').fill(String(birthYear));
  await page.getByLabel('Password').fill('a long test password');
  // The API allows 20 sign-ins and sign-ups a minute per address; a long serial run can use that up, so wait and retry.
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Create account' }).click();
    const limited = page.getByText('Too many requests, please slow down');
    await Promise.race([page.waitForURL(/\/profile/, { timeout: 15_000 }), limited.waitFor({ timeout: 15_000 })]).catch(() => undefined);
    if (!(await limited.isVisible())) break;
    await page.waitForTimeout(20_000);
  }
  await expect(page).toHaveURL(/\/profile/);
  return id;
}

test('friends: add by code, accept, see presence, send a challenge, block', async ({ page, browser }) => {
  await page.goto('/friends');
  await expect(page.getByRole('link', { name: 'Create a free account' })).toBeVisible();
  const a = await registerIn(page, 'fra');
  const other = await browser.newContext();
  const pb = await other.newPage();
  const b = await registerIn(pb, 'frb');
  await pb.goto('/friends');
  const code = (await pb.getByTestId('friend-code').textContent())!;

  await page.goto('/friends');
  await page.getByLabel('Friend code or username').fill(code);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText(`Request sent to ${b}`);

  await pb.reload();
  await pb.getByRole('button', { name: `Accept ${a}` }).click();
  await expect(pb.getByRole('status')).toContainText('are friends');

  // B plays; A sees it. A then challenges B from the end of a run.
  await pb.goto('/game/glowworm');
  await pb.getByRole('button', { name: '▶ Play now' }).click();
  await expect(pb.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Play' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your friends (1)' })).toBeVisible();
  await expect(page.getByText('playing Glowworm')).toBeVisible();

  const frame = await startGame(page, 'glowworm', 'Practice');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Challenge a friend' }).click();
  await page.getByRole('link', { name: 'Send to friends on Joyloop' }).click();
  await page.getByRole('button', { name: `Send to ${b}` }).click();
  await expect(page.getByText('✓ sent')).toBeVisible();

  await pb.goto('/friends');
  await expect(pb.getByRole('link', { name: new RegExp(`${a}: beat \\d+ in Glowworm`) })).toBeVisible();
  await pb.getByText('More').click();
  await pb.getByRole('button', { name: 'Block' }).click();
  await expect(pb.getByRole('status')).toContainText('is blocked');
  await expect(pb.getByRole('heading', { name: 'Your friends (0)' })).toBeVisible();
  await expect(pb.getByRole('button', { name: `Unblock ${a}` })).toBeVisible();
  await other.close();
});

test('live room: two players take turns in Stack Four, a spectator watches, the game ends and a rematch starts', async ({ page, browser }) => {
  await page.goto('/game/stack-four');
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page).toHaveURL(/\/room\/[A-Z2-9]{6}$/);
  const code = (await page.getByTestId('room-code').textContent())!.trim();
  await expect(page.getByRole('status')).toHaveText('Waiting for someone to join');

  const ctxB = await browser.newContext(); const pb = await ctxB.newPage();
  await pb.goto('/game/stack-four');
  await pb.getByLabel('Room code').fill(code.toLowerCase());
  await pb.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(pb).toHaveURL(new RegExp(`/room/${code}$`));
  await expect(page.getByRole('status')).toHaveText('Your turn');
  await expect(pb.getByRole('status')).toHaveText(/'s turn$/);

  const ctxS = await browser.newContext(); const ps = await ctxS.newPage();
  await ps.goto(`/room/${code}`);
  await expect(page.getByText('1 watching')).toBeVisible();

  const fa = page.frameLocator('iframe[title$="game"]');
  const fb = pb.frameLocator('iframe[title$="game"]');
  for (let i = 0; i < 3; i++) {
    await fa.getByRole('button', { name: /^Column 1:/ }).click();
    await expect(pb.getByRole('status')).toHaveText('Your turn');
    await fb.getByRole('button', { name: /^Column 2:/ }).click();
    await expect(page.getByRole('status')).toHaveText('Your turn');
  }
  await fa.getByRole('button', { name: /^Column 1:/ }).click();
  await expect(page.getByRole('status')).toHaveText('You won');
  await expect(pb.getByRole('status')).toHaveText(/ won$/);
  await expect(ps.getByRole('status')).toHaveText(/ won$/);
  await expect(ps.frameLocator('iframe[title$="game"]').getByRole('button', { name: /^Column 1: 2 spaces left/ })).toBeVisible();

  await page.getByRole('button', { name: 'Rematch' }).click();
  await pb.getByRole('button', { name: 'Accept rematch' }).click();
  await expect(pb.getByRole('status')).toHaveText('Your turn'); // the other player starts the rematch
  await ctxB.close(); await ctxS.close();
});

test('live room: the board appears even when the game frame loads before the page has caught up', async ({ page, browser }) => {
  await page.goto('/game/stack-four');
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page).toHaveURL(/\/room\/[A-Z2-9]{6}$/);
  const code = page.url().slice(-6);

  const ctxB = await browser.newContext(); const pb = await ctxB.newPage();
  // React schedules its later work through a MessageChannel. Delaying it stands in for a busy device.
  await pb.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: unknown[]) { setTimeout(() => Reflect.apply(post, this, args), 400); };
  });
  await pb.goto(`/room/${code}`);
  await expect(pb.getByRole('status')).toHaveText(/turn$/);
  await expect(pb.frameLocator('iframe[title$="game"]').getByRole('button', { name: /^Column 2:/ })).toBeVisible();
  await ctxB.close();
});

test('live ops: season points, events calendar, community goal, tournament registration, cosmetics and rankings', async ({ page, browser, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const H = { Authorization: `Bearer ${admin.token}` };
  const tag = Date.now().toString(36);
  const now = Date.now();
  expect((await api.post('/api/v1/admin/events', { headers: H, data: { slug: `goal-${tag}`, title: `Snowball goal ${tag}`, kind: 'community-goal', startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 86400_000).toISOString(), published: true, config: { metric: 'finishes', target: 500 }, rewardItem: 'badge-community', reason: 'e2e' } })).status()).toBe(201);
  expect((await api.post('/api/v1/admin/tournaments', { headers: H, data: { slug: `cup-${tag}`, title: `Frost Cup ${tag}`, game: 'glowworm', capacity: 8, registrationOpens: new Date(now - 60_000).toISOString(), startsAt: new Date(now + 86400_000).toISOString(), roundHours: 24, rewardItem: 'title-champion', reason: 'e2e' } })).status()).toBe(201);

  // A ranked run earns season points (GAM-011).
  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
  await expect(page.getByTestId('season-card')).toContainText('season points');
  await page.goto('/season');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Season 1: Winter Lights');
  expect(Number(await page.getByTestId('season-points').textContent())).toBeGreaterThanOrEqual(10);
  await expect(page.getByText('Finish 10 runs of Glowworm')).toBeVisible();

  // Calendar and the community goal (OPS-004, TRN-006).
  await page.goto('/events');
  await page.getByRole('link', { name: `Snowball goal ${tag}` }).click();
  await expect(page.getByRole('heading', { name: 'Community goal' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Community progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Collect reward' })).toBeDisabled();

  // Cosmetics (USR-016): wear the starter title.
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Wear Newcomer' }).click();
  await expect(page.getByTestId('equipped-title')).toHaveText('Newcomer');

  // Tournaments need an account (TRN-004).
  await page.goto(`/tournaments/cup-${tag}`);
  await expect(page.getByText('Tournaments need a free account.')).toBeVisible();
  const ctx = await browser.newContext(); const p2 = await ctx.newPage();
  await registerIn(p2, 'cup');
  await p2.goto(`/tournaments/cup-${tag}`);
  await p2.getByRole('button', { name: 'Register' }).click();
  await expect(p2.getByText("You're registered.")).toBeVisible();
  await expect(p2.getByRole('heading', { name: 'Registered players' })).toBeVisible();
  await ctx.close();

  // Boards and rankings (SCR-007, SCR-008).
  await page.goto('/game/glowworm');
  await page.getByRole('tab', { name: 'This month' }).click();
  await page.getByRole('button', { name: 'My country' }).click();
  await expect(page.getByText('Choose a country, or set yours on your profile')).toBeVisible();
  await page.goto('/rankings');
  await expect(page.getByRole('heading', { name: /How points work \(rules v1\)/ })).toBeVisible();
  await api.dispose();
});

test('community: forum thread and reply, a review after playing, a poll vote and a feature idea', async ({ page, browser, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const tag = Date.now().toString(36);
  expect((await api.post('/api/v1/admin/polls', { headers: { Authorization: `Bearer ${admin.token}` }, data: { question: `Favourite puzzle ${tag}?`, options: ['Mine Meadow', 'Pair Bloom'], closesAt: new Date(Date.now() + 86400_000).toISOString(), reason: 'e2e' } })).status()).toBe(201);

  await registerIn(page, 'fa');
  await page.goto('/forums');
  await page.getByRole('link', { name: 'General chat' }).click();
  await page.getByLabel('Title').fill(`Morning routine ${tag}`);
  await page.getByLabel('Message').fill('Daily challenges with coffee, every day.');
  await page.getByRole('button', { name: 'Post thread' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Morning routine ${tag}`);
  const threadUrl = page.url();

  const ctx = await browser.newContext(); const pb = await ctx.newPage();
  await registerIn(pb, 'fb');
  await pb.goto(threadUrl);
  await pb.getByLabel('Your reply').fill('Same here, Sprint Sums first.');
  await pb.getByRole('button', { name: 'Post reply' }).click();
  await expect(pb.getByText('Same here, Sprint Sums first.')).toBeVisible();
  await pb.getByRole('button', { name: 'Report' }).first().click();
  await expect(pb.getByLabel('Why?')).toBeVisible();
  await pb.getByRole('button', { name: 'Cancel' }).click();
  await ctx.close();
  await page.reload();
  await expect(page.getByText('Same here, Sprint Sums first.')).toBeVisible();
  await page.goto('/forums');
  await page.getByLabel('Search the forums').fill('coffee');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: `Morning routine ${tag}` })).toBeVisible();

  // Review after finishing a game (GD-015).
  const frame = await startGame(page, 'glowworm');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await page.reload();
  const reviewText = `Simple to learn and the daily pattern keeps me coming back. (${Date.now().toString(36)})`; // unique: browsers share one database
  await page.getByLabel('Write a review').fill(reviewText);
  await page.getByRole('button', { name: 'Post review' }).click();
  await expect(page.locator('#reviews').getByRole('paragraph').filter({ hasText: reviewText })).toBeVisible();

  // Polls and ideas (SOC-014).
  await page.goto('/community');
  const poll = page.locator('fieldset:not(.hydration-gate)', { hasText: `Favourite puzzle ${tag}?` });
  await poll.getByRole('button', { name: 'Pair Bloom' }).click();
  await expect(poll.getByText('Pair Bloom (your vote)')).toBeVisible();
  await expect(poll.getByText('100%')).toBeVisible();
  await page.getByLabel('Your idea').fill(`Colour-blind palettes ${tag}`);
  await page.getByRole('button', { name: 'Suggest' }).click();
  await expect(page.getByText('The team checks new ideas before they are listed for voting.')).toBeVisible();
  await expect(page.locator('li', { hasText: `Colour-blind palettes ${tag}` }).getByText('Waiting for the team')).toBeVisible();
  await api.dispose();
});

test('groups and sharing: make a team, join by code, team board, follow a game, share a screenshot, wishlist a coming game', async ({ page, browser, playwright }) => {
  const tag = Date.now().toString(36).slice(-5);
  await registerIn(page, 'ga');
  await page.goto('/groups');
  await page.getByLabel('Type').selectOption('team');
  await page.getByLabel('Name').fill(`Glow Crew ${tag}`);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Glow Crew ${tag}`);
  const code = (await page.getByTestId('invite-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  await expect(page.getByRole('heading', { name: 'Team board this week' })).toBeVisible();

  const ctx = await browser.newContext(); const pb = await ctx.newPage();
  const b = await registerIn(pb, 'gb');
  await pb.goto('/groups');
  await pb.getByLabel('Invite code').fill(code);
  await pb.getByRole('button', { name: 'Join' }).click();
  await expect(pb.getByRole('heading', { level: 1 })).toContainText(`Glow Crew ${tag}`);
  await expect(pb.getByText(`${b} (you)`)).toBeVisible();
  await expect(pb.getByTestId('invite-code')).toHaveCount(0); // members don't see the code
  await ctx.close();
  await page.reload();
  await expect(page.getByText(b, { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make officer' })).toBeVisible();

  // Follow a game (GD-018), then share a screenshot from the player (SOC-016).
  const frame = await startGame(page, 'glowworm');
  await page.getByRole('button', { name: 'Follow game' }).click();
  await expect(page.getByRole('button', { name: '✓ Following game' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Play' })).toBeVisible();
  await page.getByRole('button', { name: 'Take a screenshot to share' }).click();
  await expect(page.getByText('Screenshot ready. Add a caption and share it below.')).toBeVisible();
  await expect(page.getByAltText('Preview of your screenshot')).toBeVisible();
  await page.getByLabel('Caption (optional)').fill('Ready to glow');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByText('A moderator checks every picture and clip')).toBeVisible();
  await expect(page.locator('#media-share').getByText('Waiting for a moderator')).toBeVisible();

  // Coming soon and the wishlist (DIS-039).
  // Every game announced earlier has shipped, so announce a test entry as an admin would.
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const soon = `soon-${tag}`;
  const made = await api.post('/api/v1/admin/upcoming', { headers: { Authorization: `Bearer ${admin.token}` }, data: { slug: soon, title: `Soon Game ${tag}`, description: 'A game that is coming soon.', expected: 'Spring', reason: 'e2e announce' } });
  expect(made.status()).toBe(201);
  await api.dispose();
  await page.goto('/upcoming');
  const card = page.locator('li', { hasText: `Soon Game ${tag}` });
  await card.getByRole('button', { name: 'Add to wishlist' }).click();
  await expect(card.getByRole('button', { name: '✓ On your wishlist' })).toBeVisible();
});

test('family: child profile with time settings, shared family device, PIN back to the parent, and a QR handoff', async ({ page, browser }) => {
  await registerIn(page, 'fam');
  await page.goto('/family');
  await page.getByLabel('First name or nickname').fill('Robin');
  await page.getByRole('button', { name: 'Add profile' }).click();
  await expect(page.getByText('Added Robin.')).toBeVisible();
  await page.locator('summary', { hasText: 'Robin' }).click();
  await page.getByLabel('Bedtime starts').selectOption('');
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.getByLabel('PIN (4 to 8 digits)').fill('2468');
  await page.getByLabel('Your password').fill('a long test password');
  await page.getByRole('button', { name: 'Save PIN' }).click();
  await expect(page.getByText('Parent PIN saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Make this browser a family device' }).click();
  await expect(page.getByRole('heading', { name: "Who's playing?" })).toBeVisible();

  // Switch to the child: no password; child tools are limited.
  await page.getByRole('button', { name: /Robin/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/family');
  await expect(page.getByRole('heading', { name: 'Hi Robin!' })).toBeVisible();
  await page.goto('/game/stack-four');
  await expect(page.getByRole('button', { name: 'Quick match' })).toHaveCount(0);
  await expect(page.getByText('Your rooms are for your family.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Continue on another device' })).toHaveCount(0);

  // Back to the grown-up with the PIN.
  await page.goto('/family');
  await page.getByRole('button', { name: /grown-up/ }).click();
  await page.getByLabel('Parent PIN').fill('2468');
  await page.getByRole('button', { name: 'Switch' }).click();
  await expect(page.getByRole('heading', { name: /Child profiles/ })).toBeVisible();

  // QR handoff to a fresh browser, deep-linked to a level (PLY-028).
  await page.goto('/game/prism-breaker?level=2');
  await page.getByRole('button', { name: 'Show a QR code' }).click();
  await expect(page.getByRole('img', { name: /QR code that opens Prism Breaker/ })).toBeVisible();
  const code = (await page.getByTestId('handoff-code').textContent())!.trim();
  const ctx = await browser.newContext(); const other = await ctx.newPage();
  await other.goto(`/handoff/${code}`);
  await expect(other.getByText('Sign in here to keep your saves and scores together')).toBeVisible();
  await other.getByRole('link', { name: 'Play as a guest' }).click();
  await expect(other).toHaveURL(/\/game\/prism-breaker\?level=2/);
  await expect(other.getByRole('button', { name: 'Practice' })).toHaveAttribute('aria-pressed', 'true');
  await ctx.close();
});

test('daily extras and playlists: Game of the Day, trivia, a fact, Performance Lab, and a shared, remixed playlist', async ({ page, browser }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /^🌟 Game of the Day: / })).toBeVisible();

  await page.goto('/daily');
  await expect(page.getByRole('heading', { name: 'Daily trivia' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Did you know?' })).toBeVisible();
  await page.getByRole('group', { name: 'Answers' }).getByRole('button').first().click();
  await expect(page.getByRole('status').filter({ hasText: /Right!|Not quite/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Take the test' })).toHaveAttribute('href', '/game/reflex-lab?mode=daily');

  await page.goto('/performance');
  await expect(page.getByRole('row', { name: /Number Garden .* KB/ })).toBeVisible();

  await registerIn(page, 'pl');
  await page.goto('/game/pop-drift');
  await page.getByRole('button', { name: '➕ Add to playlist' }).click();
  await page.getByRole('button', { name: 'New playlist with this game' }).click();
  await expect(page.getByText('Made a new playlist: My Pop Drift mix.')).toBeVisible();
  await page.goto('/game/word-weave');
  await page.getByRole('button', { name: '➕ Add to playlist' }).click();
  await page.getByRole('button', { name: 'My Pop Drift mix (1)' }).click();
  await expect(page.getByText('Added Word Weave to My Pop Drift mix.')).toBeVisible();
  await page.goto('/playlists');
  await page.getByRole('link', { name: 'My Pop Drift mix' }).click();
  await expect(page.getByRole('heading', { name: 'My Pop Drift mix' })).toBeVisible();
  await page.getByRole('button', { name: 'Share by link' }).click();
  await expect(page.getByRole('button', { name: 'Make private' })).toBeVisible();
  const url = page.url();

  const other = await browser.newPage();
  await registerIn(other, 'rx');
  await other.goto(url);
  await expect(other.getByText(/A playlist by pl/)).toBeVisible();
  await other.getByRole('button', { name: 'Remix into my playlists' }).click();
  await expect(other.getByRole('heading', { name: 'My Pop Drift mix (remix)' })).toBeVisible();
  await expect(other.getByRole('link', { name: /^Word Weave/ }).first()).toBeVisible();
  await other.close();
});

test('ads (off by default): labelled house ads, rewarded XP for watching, ad consent, and the admin reconciliation view', async ({ page, playwright }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  await expect(page.getByTestId('ad-banner')).toHaveCount(0);
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const auth = { Authorization: `Bearer ${admin.token}` };
  const rules = (await (await api.get('/api/v1/admin/ads', { headers: auth })).json()).rules;
  try {
    expect((await api.patch('/api/v1/admin/flags/ads', { headers: auth, data: { enabled: true, reason: 'e2e ads check' } })).ok()).toBe(true);
    expect((await api.put('/api/v1/admin/ads/rules', { headers: auth, data: { ...rules, minViewSeconds: 5, reason: 'shorter for e2e' } })).ok()).toBe(true);
    await page.goto('/');
    const banner = page.getByTestId('ad-banner');
    await expect(banner).toBeVisible();
    await expect(banner.getByText('Ad', { exact: true })).toBeVisible();
    await expect(banner.getByRole('link', { name: 'Why am I seeing this?' })).toBeVisible();

    await page.goto('/register');
    const id = Date.now().toString(36);
    await page.getByLabel('Email').fill(`ads-${id}@example.test`);
    await page.getByLabel('Username').fill(`ads_${id}`.slice(0, 20));
    await page.getByLabel('Year you were born').fill('1990');
    await page.getByLabel('Password').fill('a long test password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/profile/);

    await page.goto('/privacy-choices');
    await page.getByLabel(/Link the ads I see to my account/).check();
    await expect(page.getByText('Your choices are saved.')).toBeVisible();

    await page.goto('/game/glowworm');
    await expect(page.getByTestId('ad-native').getByText('Sponsored')).toBeVisible();
    const offer = page.getByTestId('rewarded-offer');
    await offer.getByRole('button', { name: 'Watch an ad for XP' }).click();
    await expect(offer.getByRole('timer')).toContainText('Clicking earns nothing');
    await expect(offer.getByText(/\+20 XP added/)).toBeVisible({ timeout: 30_000 });

    await page.context().clearCookies();
    await adminSignIn(page);
    await page.goto('/admin');
    const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Ads', exact: true }) });
    await expect(panel.getByText('Ads are on')).toBeVisible();
    await expect(panel.getByTestId('ads-reconciliation')).toBeVisible();
    await expect(panel.getByRole('cell', { name: /^Originals/ })).toBeVisible();
  } finally {
    await api.put('/api/v1/admin/ads/rules', { headers: auth, data: { ...rules, reason: 'restore after e2e' } });
    await api.patch('/api/v1/admin/flags/ads', { headers: auth, data: { enabled: false, reason: 'e2e ads check done' } });
    await api.dispose();
  }
});

test('premium (off by default): test checkout, benefits, receipt, cancel, and the admin payments view', async ({ page, playwright }) => {
  test.setTimeout(150_000);
  await page.goto('/premium');
  await expect(page.getByText('Premium is not available yet.')).toBeVisible();
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const auth = { Authorization: `Bearer ${admin.token}` };
  const plan = { name: 'Premium (monthly)', period: 'month', currency: 'INR', benefits: ['ad-free', 'extra-save-slots', 'premium-cosmetics', 'detailed-stats', 'subscriber-games'] };
  try {
    expect((await api.patch('/api/v1/admin/flags/subscriptions', { headers: auth, data: { enabled: true, reason: 'e2e premium check' } })).ok()).toBe(true);
    expect((await api.put('/api/v1/admin/plans/premium-monthly', { headers: auth, data: { ...plan, priceMinor: 9900, active: true, reason: 'e2e test price' } })).ok()).toBe(true);

    await page.goto('/register');
    const id = Date.now().toString(36);
    await page.getByLabel('Email').fill(`prem-${id}@example.test`);
    await page.getByLabel('Username').fill(`prem_${id}`.slice(0, 20));
    await page.getByLabel('Year you were born').fill('1990');
    await page.getByLabel('Password').fill('a long test password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/profile/);

    await page.goto('/premium');
    await expect(page.getByText('Test mode: payments go to a test provider and no money is charged.')).toBeVisible();
    await expect(page.getByText('₹99.00')).toBeVisible();
    await page.getByRole('button', { name: 'Choose Premium (monthly)' }).click();
    await expect(page).toHaveURL(/\/checkout\/test\//);
    await page.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(page.getByText('Payment complete. Premium is on.')).toBeVisible();
    await page.getByRole('link', { name: 'Back to Premium' }).click();
    const mine = page.getByTestId('my-premium');
    await expect(mine.getByText(/renews on/)).toBeVisible();
    await expect(mine.getByText('No ads anywhere on the site')).toBeVisible();
    await expect(page.getByTestId('detailed-stats')).toBeVisible();
    await page.getByRole('button', { name: /^Receipt JL-/ }).click();
    await expect(page.getByTestId('receipt')).toContainText('TEST MODE: no money was charged.');
    await mine.getByRole('button', { name: 'Cancel Premium' }).click();
    await expect(mine.getByText(/cancelled\. Benefits last until/)).toBeVisible();

    await page.context().clearCookies();
    await adminSignIn(page);
    await page.goto('/admin');
    const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Premium and payments' }) });
    await expect(panel.getByText('Premium is on')).toBeVisible();
    await expect(panel.getByTestId('revenue-reconciliation').getByText('(test)').first()).toBeVisible();
    await expect(panel.getByRole('cell', { name: `prem_${id}`.slice(0, 20) })).toBeVisible();
  } finally {
    await api.put('/api/v1/admin/plans/premium-monthly', { headers: auth, data: { ...plan, priceMinor: null, active: false, reason: 'e2e done' } });
    await api.patch('/api/v1/admin/flags/subscriptions', { headers: auth, data: { enabled: false, reason: 'e2e premium check done' } });
    await api.dispose();
  }
});

test('shop (off by default): earn coins, buy a frame, use a streak shield, and see nothing random', async ({ page, playwright }) => {
  test.setTimeout(120_000);
  await page.goto('/shop');
  await expect(page.getByText('The shop is not open yet.')).toBeVisible();
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const auth = { Authorization: `Bearer ${admin.token}` };
  const flag = (key: string, enabled: boolean) => api.patch(`/api/v1/admin/flags/${key}`, { headers: auth, data: { enabled, reason: 'e2e shop check' } });
  try {
    for (const k of ['coins', 'item-shop']) expect((await flag(k, true)).ok()).toBe(true);
    await page.goto('/register');
    const id = Date.now().toString(36);
    const username = `shop_${id}`.slice(0, 20);
    await page.getByLabel('Email').fill(`shop-${id}@example.test`);
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Year you were born').fill('1990');
    await page.getByLabel('Password').fill('a long test password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/profile/);
    expect((await api.post('/api/v1/admin/coins/grant', { headers: auth, data: { username, amount: 200, reason: 'e2e coins' } })).ok()).toBe(true);

    await page.goto('/shop');
    await expect(page.getByTestId('wallet').getByRole('heading', { name: 'Your coins: 200' })).toBeVisible();
    await expect(page.getByText('nothing is random')).toBeVisible();
    const frame = page.locator('section', { has: page.getByRole('heading', { name: 'Meadow frame' }) });
    await expect(frame.getByText('You get: Exactly the Meadow frame')).toBeVisible();
    await frame.getByRole('button', { name: 'Buy for 150 coins' }).click();
    await expect(page.getByText('Meadow frame is yours.')).toBeVisible();
    await expect(page.getByTestId('wallet').getByRole('heading', { name: 'Your coins: 50' })).toBeVisible();
    await expect(frame.getByText('Owned')).toBeVisible();
    await page.locator('section', { has: page.getByRole('heading', { name: 'Streak shield' }) }).getByRole('button', { name: 'Buy for 40 coins' }).click();
    await expect(page.getByText('Streak shield is yours.')).toBeVisible();
    await page.getByRole('button', { name: 'Cover that day' }).click();
    await expect(page.getByText(/is covered\. Your streak keeps going\./)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cover that day' })).toHaveCount(0);
  } finally {
    for (const k of ['coins', 'item-shop']) await flag(k, false);
    await api.dispose();
  }
});

test('developer portal (off by default): sign up, upload, certify, review, release with an AI label, and playtest link', async ({ page, browser, playwright }) => {
  test.setTimeout(180_000);
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const auth = { Authorization: `Bearer ${admin.token}` };
  const flag = (enabled: boolean) => api.patch('/api/v1/admin/flags/developer-portal', { headers: auth, data: { enabled, reason: 'e2e developer check' } });
  try {
    expect((await flag(true)).ok()).toBe(true);
    const id = Date.now().toString(36);
    await registerIn(page, 'dev');

    await page.goto('/developers');
    await page.getByLabel('Developer name').fill(`Studio ${id}`);
    await page.getByLabel('Profile address').fill(`studio-${id}`);
    await page.getByLabel(/I agree to the developer terms/).check();
    await page.getByRole('button', { name: 'Create developer profile' }).click();
    await expect(page.getByText('Your developer profile and studio are ready.')).toBeVisible();

    const slug = `tap-${id}`;
    await page.getByRole('button', { name: 'Add a game' }).click();
    const form = page.getByRole('form', { name: 'New game' });
    await form.getByLabel('Title').fill(`Tap ${id}`);
    await form.getByLabel('Game address').fill(slug);
    await form.getByLabel('Short description').fill('Tap the lights before they fade away.');
    await form.getByLabel('Description', { exact: true }).fill('A tiny reaction game made to check the developer portal end to end.');
    await form.getByLabel('How to play').fill('Tap or click each light as it appears.');
    await form.getByLabel('Rights statement').fill('All code and art were made by our studio for this game. No third-party assets.');
    await form.getByLabel('AI use').selectOption('assets');
    await form.getByRole('button', { name: 'Create game' }).click();
    await expect(page.getByText('Game created as a draft.')).toBeVisible();

    const card = page.getByTestId(`dev-game-${slug}`);
    await card.getByLabel('Version').fill('1.0.0');
    await card.getByLabel(/Build \(\.zip/).setInputFiles('tests/e2e/fixtures/tap-tap.zip');
    await card.getByRole('button', { name: 'Upload' }).click();
    await expect(page.getByText('Build uploaded and checked.')).toBeVisible();
    const panel = page.getByTestId('build-panel');
    await expect(panel.getByText('File checks: passed')).toBeVisible();
    await panel.getByRole('button', { name: 'Run certification' }).click();
    await expect(panel.getByText('Browser certification: passed')).toBeVisible({ timeout: 60_000 });
    await expect(panel.getByTestId('cert-checks').getByText(/^Pass/)).toHaveCount(6);
    await panel.getByRole('button', { name: 'Submit for review' }).click();
    await expect(panel.getByRole('heading', { name: /In review/ })).toBeVisible();

    // A playtest link works for someone else, as a practice run.
    await panel.getByRole('button', { name: 'Make playtest link' }).click();
    const link = await panel.getByTestId('playtest-link').textContent();
    const other = await browser.newContext();
    const tester = await other.newPage();
    await tester.goto(link!);
    await expect(tester.getByText('This build is not released.')).toBeVisible();
    await tester.getByRole('button', { name: '▶ Play now' }).click();
    await expect(tester.frameLocator('iframe[title$="game"]').getByRole('heading', { name: 'Tap Tap' })).toBeVisible({ timeout: 20_000 });
    await other.close();

    // Staff approve through the review queue in the admin area.
    const builds = await (await api.get('/api/v1/admin/dev-builds', { headers: auth })).json();
    const b = builds.items.find((x: { slug: string }) => x.slug === slug);
    expect((await api.post(`/api/v1/admin/dev-builds/${b.id}/review`, { headers: auth, data: { decision: 'approve', rightsConfirmed: true, contentSafe: true } })).ok()).toBe(true);

    await page.reload();
    await card.getByRole('button', { name: 'Details' }).click();
    await panel.getByRole('button', { name: 'Release' }).click();
    await expect(page.getByText('Released.')).toBeVisible();
    await page.goto(`/game/${slug}`);
    await expect(page.getByTestId('ai-disclosure')).toHaveText('Some art, sound or text made with AI tools');
    // The game asks the platform who is playing and stores a value, through the host (DEV-007, DEV-009).
    await page.getByRole('button', { name: '▶ Play now' }).click();
    const game = page.frameLocator('iframe[title$="game"]');
    await expect(game.getByText(/^Player p_[A-Za-z0-9_-]{22}$/)).toBeVisible({ timeout: 20_000 });
    await expect(game.getByText('Saved value 1')).toBeVisible();
    await expect(page.getByTestId('quality-score')).toContainText('Not enough plays yet');
    await page.getByRole('link', { name: `Studio ${id}` }).click();
    await expect(page).toHaveURL(new RegExp(`/developers/studio-${id}`));
    await expect(page.getByRole('link', { name: `Tap ${id}` })).toBeVisible();

    // Devlog (DEV-012), collection (DIS-029) and a jam entry (DEV-015) from the dashboard.
    const jamSlug = `jam-${id}`;
    const now = Date.now();
    expect((await api.post('/api/v1/admin/jams', { headers: auth, data: { slug: jamSlug, title: `Jam ${id}`, theme: 'Lights', submitFrom: new Date(now - 60_000).toISOString(), submitUntil: new Date(now + 3_600_000).toISOString(), voteUntil: new Date(now + 7_200_000).toISOString(), publish: true, reason: 'e2e jam' } })).ok()).toBe(true);
    await page.goto('/developers');
    const card2 = page.getByTestId(`dev-game-${slug}`);
    await card2.getByText('Write a devlog').click();
    await card2.getByLabel('Title').fill('Version 1.0 is out');
    await card2.getByLabel('Post').fill('Thanks for playing! More levels are coming soon.');
    await card2.getByRole('button', { name: 'Post' }).click();
    await expect(page.getByText('Devlog posted. Followers were told.')).toBeVisible();
    await page.getByText('Make a collection of games you recommend').click();
    await page.getByLabel('Title', { exact: true }).last().fill('Bright picks');
    await page.locator('#col-s').fill(`picks-${id}`);
    await page.getByLabel('Game addresses (separated by commas)').fill(`${slug}, pair-bloom`);
    await page.getByRole('button', { name: 'Save collection' }).click();
    await expect(page.getByText('Collection saved. It is on your profile.')).toBeVisible();
    const jamForm = page.getByRole('form', { name: 'Enter a jam' });
    await jamForm.getByLabel('Jam').selectOption(jamSlug);
    await jamForm.getByLabel('Game').selectOption({ label: `Tap ${id}` });
    await jamForm.getByRole('button', { name: 'Enter' }).click();
    await expect(page.getByText('Entered.')).toBeVisible();
    await page.goto(`/game/${slug}`);
    await expect(page.locator('#devlog').getByRole('heading', { name: 'Version 1.0 is out' })).toBeVisible();
    await page.goto(`/developers/studio-${id}/c/picks-${id}`);
    await expect(page.getByRole('heading', { name: 'Bright picks' })).toBeVisible();
    await expect(page.locator('.game-card')).toHaveCount(2);
    await expect(page.locator('.game-card').nth(1).getByText('✦ AI-assisted')).toBeVisible(); // our original says it was made with AI tools
    await page.goto(`/jams/${jamSlug}`);
    await expect(page.getByText('Theme:')).toBeVisible();
    await expect(page.locator('.game-card')).toHaveCount(1);
  } finally {
    await flag(false);
    await api.dispose();
  }
});

test('SDK inspector: frames a build, logs every message, simulates the host and checks the run', async ({ page }) => {
  await page.goto('/developers/inspector');
  await page.getByLabel('Game address').fill('http://localhost:4100/pair-bloom/index.html');
  await page.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByTestId('inspector-findings').getByText(/Ready\. Capabilities: .*pause/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('inspector-log').getByText(/→ HOST_INIT/).first()).toBeVisible();
  await expect(page.getByTestId('inspector-log').getByText(/← GAME_READY/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByTestId('inspector-log').getByText(/→ HOST_PAUSE/)).toBeVisible();
  await page.getByLabel('Game address').fill('ftp://example.com/game');
  await page.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByText('Use https:// or a localhost address')).toBeVisible();
});

test('developer academy: the starter and engine kit downloads exist and the starter game runs in the inspector', async ({ page, request }) => {
  await page.goto('/developers/academy');
  for (const id of ['starter-plain', 'starter-phaser', 'kit-unity', 'kit-construct']) {
    const href = await page.getByTestId(id).getAttribute('href');
    const res = await request.get(href!);
    expect(res.ok(), href!).toBe(true);
    expect(res.headers()['content-type']).toMatch(/zip/);
  }
  await page.goto('/developers/inspector');
  await page.getByLabel('Game address').fill('http://localhost:4100/starters/plain-js/index.html');
  await page.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByTestId('inspector-findings').getByText('Ready. Capabilities: pause, score, touch')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('inspector-log').getByText(/← GAME_START/)).toBeVisible();
});

test('player creations: build a level and a quiz, play them in the sandboxed games, share, and a moderator approves', async ({ page, browser, playwright }) => {
  const request = await playwright.request.newContext({ baseURL: process.env.E2E_API_URL ?? 'http://localhost:4000', extraHTTPHeaders: { 'x-h5-client': 'web' } });
  await registerIn(page, 'maker');
  // Level editor (STU-011): place bricks, save, and play it in Prism Breaker.
  await page.goto('/create/level');
  await page.getByLabel('Level name').fill('Rainbow wall');
  await page.getByRole('radio', { name: 'Prism (worth 50)' }).check({ force: true });
  await page.getByRole('gridcell', { name: 'Row 3, column 1: Tough brick (2 hits)' }).click();
  await expect(page.getByRole('gridcell', { name: 'Row 3, column 1: Prism (worth 50)' })).toBeVisible();
  await page.getByRole('button', { name: 'Save and play' }).click();
  await expect(page).toHaveURL(/\/creations\/[0-9a-f-]+\?saved=private/);
  await expect(page.getByRole('heading', { name: 'Rainbow wall', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const frame = page.frameLocator('iframe[title$="game"]');
  await expect(frame.getByText('Player-made level')).toBeVisible({ timeout: 15_000 });
  await expect(frame.getByRole('heading', { name: 'Rainbow wall' })).toBeVisible();
  const levelUrl = page.url().split('?')[0]!;

  // Mini game creator (STU-013): a quiz from the template, shared for review.
  await page.goto('/create/mini');
  await page.getByLabel('Name', { exact: true }).fill('Colour quiz');
  await page.getByLabel('Quiz: your own questions').check();
  await page.getByLabel('Question', { exact: true }).fill('What colour is the sky on a clear day?');
  await page.getByLabel('Question 1, answer 1').fill('Green');
  await page.getByLabel('Question 1, answer 2').fill('Blue');
  await page.getByLabel('Answer 2 is correct').check();
  await page.getByRole('button', { name: 'Save and share' }).click();
  await expect(page).toHaveURL(/\?saved=pending/);
  const quizUrl = page.url().split('?')[0]!;
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const qf = page.frameLocator('iframe[title$="game"]');
  await expect(qf.getByRole('heading', { name: 'Colour quiz' })).toBeVisible({ timeout: 15_000 });
  await qf.getByRole('button', { name: 'Play' }).click();
  await qf.getByRole('button', { name: '2. Blue' }).click();
  await expect(qf.getByRole('heading', { name: 'Perfect!' })).toBeVisible();
  await expect(page.getByText(/Practice run \(not ranked\)/)).toBeVisible();

  // Others can't see either yet.
  const other = await browser.newPage();
  await other.goto(quizUrl);
  await expect(other.getByRole('heading', { name: 'Not available' })).toBeVisible();
  await other.goto(levelUrl);
  await expect(other.getByRole('heading', { name: 'Not available' })).toBeVisible();

  // A moderator approves the quiz with a reason; then it is public.
  const admin = await adminLogin(request);
  const queue = await (await request.get('/api/v1/admin/creations', { headers: { Authorization: `Bearer ${admin.token}` } })).json();
  const quiz = queue.items.find((c: { id: string }) => quizUrl.endsWith(c.id));
  expect(quiz.config.questions[0].q).toBe('What colour is the sky on a clear day?');
  expect((await request.post(`/api/v1/admin/creations/${quiz.id}/approve`, { headers: { Authorization: `Bearer ${admin.token}`, 'x-h5-client': 'web' }, data: { reason: 'Friendly quiz' } })).ok()).toBe(true);
  await other.goto('/creations?kind=mini');
  await expect(other.locator(`a[href="${new URL(quizUrl).pathname}"]`)).toHaveText('Colour quiz');
  await other.goto(quizUrl);
  await expect(other.getByText(/^A mini game by maker/)).toBeVisible();
  await other.close();
  // The author sees the status on the create page.
  await page.goto('/create');
  await expect(page.getByRole('row', { name: /Colour quiz.*Public/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Rainbow wall.*Only you/ })).toBeVisible();
  await request.dispose();
});

test('store (off by default): a studio accepts a contract, lists a pay-what-you-want asset pack, and a player buys it with a test payment', async ({ page, browser, playwright }) => {
  test.setTimeout(120_000);
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const admin = await adminLogin(api);
  const auth = { Authorization: `Bearer ${admin.token}` };
  const flag = (key: string, enabled: boolean) => api.patch(`/api/v1/admin/flags/${key}`, { headers: auth, data: { enabled, reason: 'e2e store check' } });
  await page.goto('/store');
  await expect(page.getByText('The store is not open yet.')).toBeVisible();
  try {
    expect((await flag('developer-portal', true)).ok()).toBe(true);
    expect((await flag('marketplace', true)).ok()).toBe(true);
    const id = Date.now().toString(36);
    await registerIn(page, 'seller');
    await page.goto('/developers');
    await page.getByLabel('Developer name').fill(`Shop ${id}`);
    await page.getByLabel('Profile address').fill(`shop-${id}`);
    await page.getByLabel(/I agree to the developer terms/).check();
    await page.getByRole('button', { name: 'Create developer profile' }).click();
    await expect(page.getByText('Your developer profile and studio are ready.')).toBeVisible();
    const studio = (await (await page.request.get(`${API}/api/v1/dev/me`)).json()).studios[0].id as string;
    expect((await api.post(`/api/v1/admin/studios/${studio}/contracts`, { headers: auth, data: { platformShareBp: 2500, holdDays: 0, terms: 'Test-mode revenue share for the end-to-end store check.', reason: 'e2e' } })).ok()).toBe(true);
    await page.reload();
    const store = page.getByRole('region', { name: 'Store' });
    await store.getByRole('button', { name: 'Accept contract' }).click();
    await expect(store.getByText('the platform keeps 25% and you get 75%')).toBeVisible();
    await store.getByLabel('Theme').selectOption('meadow');
    await store.getByLabel('Tagline').fill('Handmade pixel art.');
    await store.getByRole('button', { name: 'Save storefront' }).click();
    await expect(page.getByText('Storefront saved.')).toBeVisible();
    await store.getByLabel('Kind').selectOption('asset-pack');
    await store.getByLabel('Item title').fill(`Pixel pack ${id}`);
    await store.getByLabel('Item description').fill('Sprites and sounds for small arcade games.');
    await store.getByLabel('What buyers may do with it').fill('Use them in any game you make. Please do not resell the files on their own.');
    await store.getByLabel('Pricing').selectOption('pwyw');
    await store.getByLabel('Minimum price').fill('50');
    await store.getByLabel('Suggested price').fill('100');
    await store.getByRole('button', { name: 'Create item' }).click();
    await expect(page.getByText('Item created.')).toBeVisible();
    await store.getByLabel(`Upload the zip for Pixel pack ${id}`).setInputFiles('tests/e2e/fixtures/tap-tap.zip');
    await expect(page.getByText('Asset pack uploaded and checked.')).toBeVisible();
    await store.getByRole('button', { name: 'List in store' }).click();
    await expect(page.getByText('Listed in the store.')).toBeVisible();
    await page.goto(`/store/studio/shop-${id}`);
    await expect(page.getByText('Handmade pixel art.')).toBeVisible();

    // A player pays what they want (above the minimum) through the test provider.
    const buyer = await browser.newPage();
    await registerIn(buyer, 'buyer');
    await buyer.goto('/store');
    await expect(buyer.getByText('Test mode: payments use the test provider')).toBeVisible();
    await buyer.getByRole('link', { name: `Pixel pack ${id}` }).click();
    await expect(buyer.getByRole('heading', { name: `Pixel pack ${id}`, level: 1 })).toBeVisible();
    await expect(buyer.getByText('Pay what you want, from ₹50.00')).toBeVisible();
    await buyer.getByLabel('Your price (INR)').fill('20');
    await buyer.getByRole('button', { name: 'Buy' }).click();
    await expect(buyer.getByText('That is below the minimum price')).toBeVisible();
    await buyer.getByLabel('Your price (INR)').fill('75');
    await buyer.getByRole('button', { name: 'Buy' }).click();
    await expect(buyer.getByRole('heading', { name: 'Test checkout' })).toBeVisible();
    await expect(buyer.getByText(`Pixel pack ${id}`)).toBeVisible();
    await buyer.getByRole('button', { name: 'Pay (test)' }).click();
    await expect(buyer.getByText("Payment complete. It's yours.")).toBeVisible();
    await buyer.getByRole('link', { name: 'Go to your library' }).click();
    await expect(buyer.getByRole('link', { name: `Pixel pack ${id}` })).toBeVisible();
    await buyer.getByRole('link', { name: `Pixel pack ${id}` }).click();
    await expect(buyer.getByRole('button', { name: 'Download' })).toBeVisible();
    await buyer.close();

    // The studio sees the sale and its 75% share.
    await page.goto('/developers');
    await expect(page.getByTestId('store-sales')).toContainText('Sales ₹75.00 · your share ₹56.25');
  } finally {
    await flag('marketplace', false);
    await flag('developer-portal', false);
    await api.dispose();
  }
});

test('web push: a player turns push on in this browser and a test notice reaches the push service (OPS-010)', async ({ page, context }) => {
  // Headless Chromium has no real push service, so the browser's subscribe call is replaced by one that points at a
  // local stand-in service (loopback endpoints are allowed outside production). Everything else is real: the service
  // worker registration, the API, the server's encryption and delivery job.
  const { createServer } = await import('node:http');
  const { createECDH, randomBytes } = await import('node:crypto');
  const got: { method: string; encoding?: string; ttl?: string; bytes: number }[] = [];
  const svc = createServer((req, res) => {
    let n = 0;
    req.on('data', (c: Buffer) => { n += c.length; });
    req.on('end', () => { got.push({ method: req.method ?? '', encoding: req.headers['content-encoding'] as string, ttl: req.headers.ttl as string, bytes: n }); res.writeHead(201).end(); });
  });
  await new Promise<void>((r) => svc.listen(0, '127.0.0.1', () => r()));
  const port = (svc.address() as { port: number }).port;
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const sub = { endpoint: `http://127.0.0.1:${port}/push/${Date.now()}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
  await page.addInitScript((s) => {
    let current: unknown = null;
    const make = () => ({ endpoint: s.endpoint, toJSON: () => s, unsubscribe: async () => { current = null; return true; } });
    PushManager.prototype.subscribe = async function () { current = make(); return current as PushSubscription; };
    PushManager.prototype.getSubscription = async function () { return current as PushSubscription | null; };
    // WebKit's headless permission prompt doesn't always answer; the permission itself is not what is tested here.
    try { Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); Notification.requestPermission = async () => 'granted'; } catch { /* read-only */ }
  }, sub);
  try {
    await context.grantPermissions(['notifications'], { origin: 'http://localhost:3000' });
    await registerIn(page, 'push');
    await page.goto('/notifications');
    const box = page.getByTestId('push-toggle');
    await box.getByRole('button', { name: 'Turn on push' }).click();
    await expect(box.getByText('On in this browser.')).toBeVisible({ timeout: 20_000 });
    await box.getByRole('button', { name: 'Send a test' }).click();
    await expect(box.getByRole('status')).toHaveText('Test sent.');
    await expect.poll(() => got.length, { timeout: 40_000 }).toBeGreaterThan(0); // the delivery job runs every 15 s
    expect(got[0]).toMatchObject({ method: 'POST', encoding: 'aes128gcm' });
    expect(got[0].bytes).toBeGreaterThan(80); // encrypted, never the plain text
    await box.getByRole('button', { name: 'Turn off push' }).click();
    await expect(box.getByRole('button', { name: 'Turn on push' })).toBeVisible();
  } finally { svc.close(); }
});

test('languages: Hindi and Arabic pages, the selector remembers the choice, hreflang and game languages (I18N-001, DIS-005, SEO-004, GD-005)', async ({ page }) => {
  await page.goto('/hi/games');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.getByRole('navigation', { name: 'मुख्य' }).getByRole('link', { name: 'सभी गेम' })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/hi\/games$/);
  for (const l of ['en', 'hi', 'gu', 'ar', 'es', 'fr', 'pt', 'x-default']) await expect(page.locator(`link[rel="alternate"][hreflang="${l}"]`)).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveAttribute('href', /\/ar\/games$/);

  await page.getByTestId('language-select').selectOption('ar');
  await expect(page).toHaveURL(/\/ar\/games$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('navigation', { name: 'الرئيسية' }).getByRole('link', { name: 'كل الألعاب' })).toBeVisible();
  // The choice is remembered: an address without a language opens in Arabic.
  await page.goto('/daily');
  await expect(page).toHaveURL(/\/ar\/daily$/);
  // Game pages say which languages the game itself is in, named in the reader's language.
  await page.goto('/ar/game/prism-breaker');
  await expect(page.getByTestId('game-languages')).toContainText('الإنجليزية');
  // Back to English: unprefixed addresses again, left to right.
  await page.getByTestId('language-select').selectOption('en');
  await expect(page).toHaveURL(/\/game\/prism-breaker$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByTestId('game-languages')).toHaveText('English');
  await page.goto('/daily');
  await expect(page).toHaveURL(/\/daily$/);
  const sm = await (await page.request.get('/sitemap.xml')).text();
  expect(sm).toContain('hreflang="gu"');
});

test('publisher portal: sandbox key, allowed site, embed on that site only, verification, QR launch, TV and kiosk modes (MKT-006, MKT-007, MKT-009, MKT-010, FND-017)', async ({ page, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const auth = { Authorization: `Bearer ${(await adminLogin(api)).token}` };
  await api.patch('/api/v1/admin/flags/publisher-portal', { headers: auth, data: { enabled: true, reason: 'e2e publisher portal' } });
  const { createServer } = await import('node:http');
  // A partner page on another origin that embeds one game.
  const partner = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Partner</title><h1>Partner site</h1><iframe id="w" src="http://localhost:3000${req.url}" width="800" height="600" title="Embedded game"></iframe>`); });
  await new Promise<void>((r) => partner.listen(0, '127.0.0.1', () => r()));
  const port = (partner.address() as { port: number }).port;
  try {
    const name = await registerIn(page, 'pub');
    const slug = `p-${name.slice(-10)}`.replace(/[^a-z0-9-]/g, '');
    await page.goto('/publishers');
    await page.getByLabel('Business or site name').fill('E2E Arcade');
    await page.getByLabel('Short name (used in embed addresses)').fill(slug);
    await page.getByLabel('Website').fill('https://e2e-arcade.example');
    await page.getByLabel(/I agree to the publisher terms/).check();
    await page.getByRole('button', { name: 'Create publisher account' }).click();
    await expect(page.getByTestId('publisher-status')).toContainText('Waiting for verification');
    // Sandbox key, shown once.
    await page.getByRole('textbox', { name: 'Name' }).fill('test key');
    await page.getByRole('button', { name: 'Create key' }).click();
    await expect(page.getByTestId('new-key')).toHaveText(/^jl_sandbox_[0-9a-f]{12}_/);
    const key = (await page.getByTestId('new-key').textContent())!;
    // Allowed site and one game.
    await page.getByLabel('Allowed sites').fill(`http://127.0.0.1:${port}`);
    await page.getByRole('button', { name: 'Save sites' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Allowed sites saved.' })).toBeVisible();
    await page.getByRole('button', { name: 'Offer Glowworm' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Glowworm added.' })).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(`/embed/${slug}/glowworm`) })).toBeVisible();
    const partnerApi = await api.get('/api/v1/partner/v1/games', { headers: { 'X-Api-Key': key } });
    expect((await partnerApi.json()).items.map((g: { slug: string }) => g.slug)).toEqual(['glowworm']);

    // The embed works on the allowed site and is refused elsewhere (frame-ancestors).
    await page.goto(`http://127.0.0.1:${port}/embed/${slug}/glowworm`);
    const frame = page.frameLocator('#w');
    await frame.getByRole('button', { name: /Play now/ }).click({ timeout: 20_000 });
    await expect(frame.locator('iframe').first()).toBeVisible({ timeout: 20_000 }); // the game itself, inside our embed page
    const own = await page.request.get(`/embed/${slug}/glowworm`);
    expect(own.headers()['content-security-policy']).toContain(`frame-ancestors http://127.0.0.1:${port}`);
    const other = await page.request.get('/embed/nobody-here/glowworm');
    expect(other.headers()['content-security-policy']).toContain("frame-ancestors 'none'");

    // QR launch opens the game and is counted; staff verification enables live keys.
    await page.goto(`/launch/${slug}/glowworm`);
    await expect(page).toHaveURL(/\/game\/glowworm\?ref=/);
    const pubs = (await (await api.get('/api/v1/admin/publishers', { headers: auth })).json()).items as { id: string; slug: string }[];
    const id = pubs.find((p) => p.slug === slug)!.id;
    expect((await api.post(`/api/v1/admin/publishers/${id}/verify`, { headers: auth, data: { reason: 'e2e verified' } })).status()).toBe(200);
    await page.goto('/publishers');
    await expect(page.getByTestId('publisher-status')).toContainText('Verified');
    await expect(page.getByRole('cell', { name: 'QR launches' })).toBeVisible();

    // TV mode: arrow keys move between big tiles; kiosk mode has no sign-in or menus.
    await page.goto('/tv');
    const tiles = page.locator('.big-tile');
    await expect(tiles.first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(tiles.nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/tv\/play\//);
    await expect(page.getByRole('link', { name: '← All games' })).toBeVisible();
    await page.goto('/kiosk');
    await expect(page.getByRole('heading', { name: 'Play a game' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    // A kiosk game returns to the start after 3 minutes without input, ready for the next visitor.
    await page.clock.install();
    await page.locator('.big-tile').first().click();
    await expect(page).toHaveURL(/\/kiosk\/play\//);
    await expect(page.getByText('Returns to all games after 3 minutes without play.')).toBeVisible();
    // Keep moving the clock on until the page goes back (slower engines may still be settling the idle timer).
    await expect.poll(async () => { await page.clock.fastForward(181_000); return new URL(page.url()).pathname; }, { timeout: 20_000 }).toBe('/kiosk');
  } finally {
    partner.close();
    await api.patch('/api/v1/admin/flags/publisher-portal', { headers: auth, data: { enabled: false, reason: 'e2e done' } });
  }
});

test('white-label site: own host, name and colours, only its games, a game reskin, and a CMS page (I18N-002, CMP-004, ADM-013)', async ({ page, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const auth = { Authorization: `Bearer ${(await adminLogin(api)).token}` };
  const tag = Date.now().toString(36);
  const host = `t${tag}.localhost:3000`;
  const site = { slug: `t-${tag}`, name: `Sunny ${tag}`, hosts: [host], status: 'active', theme: { brand: '#0b6e4f', accent: '#ffb000', tagline: 'Bright little games' }, skin: { primary: '#ff6a00', accent: '#00a3ff', label: 'Sunny' }, gameScope: 'list', games: ['prism-breaker', 'pair-bloom'], reason: 'e2e white label' };
  expect((await api.post('/api/v1/admin/tenants', { headers: auth, data: site })).status()).toBe(201);
  expect((await api.put('/api/v1/admin/pages/e2e-help-' + tag, { headers: auth, data: { title: 'Sunny help', body: '## Getting started\n\nPick a game and press Play.', status: 'published', reason: 'e2e page' } })).status()).toBe(200);
  // The API learns new site addresses within 30 seconds.
  await page.waitForTimeout(31_000);
  await page.goto(`http://${host}/games`);
  await expect(page.locator('header .logo')).toContainText(site.name);
  await expect(page).toHaveTitle(new RegExp(site.name));
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())).toBe('#0b6e4f');
  await expect(page.getByText(/^2 games$/)).toBeVisible();
  const notListed = await page.goto(`http://${host}/game/glowworm`);
  expect(notListed?.status()).toBe(404);
  await page.goto(`http://${host}/game/prism-breaker`);
  await page.getByRole('button', { name: /Play now/ }).click();
  await expect(page.frameLocator('iframe[title$="game"]').locator('[data-skin]')).toHaveText('Sunny edition', { timeout: 20_000 });
  // The main site is unchanged.
  await page.goto('/games');
  await expect(page.locator('header .logo')).toContainText('Joyloop');
  await page.goto(`/info/e2e-help-${tag}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sunny help');
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await api.put(`/api/v1/admin/tenants/${site.slug}`, { headers: auth, data: { ...site, status: 'paused', reason: 'e2e done' } });
});

test('educator class and phone sign-in: apply, verified by staff, class by code, learner by nickname, report; phone code sign-in (UX-010, USR-011)', async ({ page, browser, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const auth = { Authorization: `Bearer ${(await adminLogin(api)).token}` };
  for (const key of ['educator-programme', 'phone-login']) expect((await api.patch(`/api/v1/admin/flags/${key}`, { headers: auth, data: { enabled: true, reason: 'e2e educator check' } })).ok()).toBe(true);
  const lastCode = async (phone: string) => {
    const items = (await (await api.get('/api/v1/admin/sms-outbox', { headers: auth })).json()).items as { phone: string; body: string }[];
    return /(\d{6})/.exec(items.find((x) => x.phone === phone)?.body ?? '')?.[1] ?? '';
  };
  // The code is read only once the text has been sent; reading earlier could find nothing.
  const sentCode = async (phone: string) => { let c = ''; await expect.poll(async () => (c = await lastCode(phone))).toMatch(/^\d{6}$/); return c; };
  try {
    const username = await registerIn(page, 'teach', 1984);
    await page.goto('/educators');
    await page.getByLabel('School or organisation').fill('Hill School');
    await page.getByLabel('Your role').fill('Teacher');
    await page.getByLabel(/I am an adult educator/).check();
    await page.getByRole('button', { name: 'Apply as an educator' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'We will check your details' })).toBeVisible();
    const ed = ((await (await api.get('/api/v1/admin/educators', { headers: auth })).json()).items as { userId: string; username: string }[]).find((x) => x.username === username)!;
    expect((await api.post(`/api/v1/admin/educators/${ed.userId}/verify`, { headers: auth, data: { reason: 'e2e checked school' } })).ok()).toBe(true);
    await page.reload();
    await page.getByLabel('Class name').fill('Class 5B');
    await page.getByLabel(/^Games/).fill('sprint-sums');
    await page.getByRole('button', { name: 'Create class' }).click();
    const code = (await page.getByTestId('join-code').textContent())!.trim();
    expect(code).toMatch(/^[A-Z2-9]{6}$/);

    // A learner joins as a guest with a nickname.
    const kidCtx = await browser.newContext();
    const kid = await kidCtx.newPage();
    await kid.goto('/class');
    await kid.getByLabel('Class code').fill(code.toLowerCase());
    await kid.getByLabel('Nickname').fill('Star Fox');
    await kid.getByRole('button', { name: 'Join class' }).click();
    await expect(kid.getByRole('heading', { name: 'Class 5B' })).toBeVisible();
    await expect(kid.getByRole('link', { name: 'Sprint Sums' })).toBeVisible();
    await kidCtx.close();
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('class-report').getByRole('cell', { name: 'Star Fox', exact: true })).toBeVisible();

    // Phone: verify on the profile, then sign in with a code from a fresh browser.
    const phone = `+9198${String(Date.now()).slice(-8)}`;
    await page.goto('/profile?tab=privacy');
    await page.getByLabel('Phone number, with country code').fill(phone);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel(/Code sent to/).fill(await sentCode(phone));
    await page.getByRole('button', { name: 'Verify phone' }).click();
    await expect(page.getByText(/Phone verified/)).toBeVisible();
    const fresh = await browser.newContext();
    const p2 = await fresh.newPage();
    await p2.goto('/login');
    await p2.getByRole('button', { name: 'Sign in with a phone code instead' }).click();
    await p2.getByLabel('Phone number, with country code').fill(phone);
    await p2.getByRole('button', { name: 'Send code' }).click();
    await expect(p2.getByText('If this number is on an account, we sent it a code.')).toBeVisible();
    await p2.getByLabel('Code', { exact: true }).fill(await sentCode(phone));
    await p2.getByTestId('phone-login').getByRole('button', { name: 'Sign in' }).click();
    await expect(p2).toHaveURL(/\/profile/);
    await expect(p2.getByText(username).first()).toBeVisible();
    await fresh.close();
  } finally {
    for (const key of ['educator-programme', 'phone-login']) await api.patch(`/api/v1/admin/flags/${key}`, { headers: auth, data: { enabled: false, reason: 'e2e educator check done' } });
  }
});

test('publishing bridge: an exported game runs on another site and talks the bridge protocol; picture-in-picture keeps the run (CMP-002, PLY-032)', async ({ page, browserName }) => {
  const { spawnSync } = await import('node:child_process');
  const { createServer } = await import('node:http');
  const { readFileSync, existsSync } = await import('node:fs');
  const { join, normalize } = await import('node:path');
  const games = join(process.cwd(), 'games');
  expect(spawnSync('node', ['scripts/export.mjs', 'prism-breaker', '--out=export-e2e'], { cwd: games }).status).toBe(0);
  const dir = join(games, 'export-e2e', 'prism-breaker-postmessage');
  // A stand-in for another portal: its own origin, framing the exported build.
  const parent = `<!doctype html><title>Other portal</title><iframe id="g" title="bridged game" src="/game/index.html" width="640" height="480" allow="picture-in-picture"></iframe>
    <script>window.events=[];addEventListener('message',e=>{if(e.data&&e.data.protocol==='joyloop-bridge/1')events.push(e.data.event)});</script>`;
  const server = createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0]!;
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(parent); return; }
    const file = normalize(join(dir, url.replace(/^\/game\//, '')));
    if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(4799, '127.0.0.1', () => r()));
  try {
    await page.goto('http://127.0.0.1:4799/');
    const frame = page.frameLocator('#g');
    await expect.poll(() => page.evaluate(() => (window as unknown as { events: string[] }).events)).toContain('ready');
    await frame.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { events: string[] }).events)).toContain('gameplayStart');
    // The portal pauses the game through the bridge.
    await page.evaluate(() => (document.getElementById('g') as HTMLIFrameElement).contentWindow!.postMessage({ protocol: 'joyloop-bridge/1', command: 'pause' }, '*'));
    await expect(frame.getByRole('heading', { name: 'Paused' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { events: string[] }).events)).toContain('gameplayStop');
    await frame.getByRole('button', { name: 'Resume' }).click();

    // PLY-032: the floating window shows the same running canvas; the run is not restarted. Browsers without the
    // picture-in-picture API for pages (Firefox) are not offered the button.
    const supported = await page.frame({ url: /\/game\/index\.html/ })!.evaluate(() => !!document.pictureInPictureEnabled);
    if (!supported) { expect(browserName).not.toBe('chromium'); await expect(frame.getByRole('button', { name: 'Pop out into a floating window' })).toHaveCount(0); return; }
    const pip = frame.getByRole('button', { name: 'Pop out into a floating window' });
    await expect(pip).toBeVisible();
    await pip.click();
    await expect(pip).toHaveAttribute('aria-pressed', 'true');
    const g = page.frame({ url: /\/game\/index\.html/ })!;
    expect(await g.evaluate(() => !!document.pictureInPictureElement)).toBe(true);
    await expect(frame.getByRole('heading', { name: 'Paused' })).toBeHidden();
    await pip.click();
    await expect(pip).toHaveAttribute('aria-pressed', 'false');
    expect((await page.evaluate(() => (window as unknown as { events: string[] }).events)).filter((e) => e === 'ready')).toHaveLength(1);
  } finally { server.close(); }
});

test('school site: all-ages games only, social and shopping pages closed, not indexed (CMP-003)', async ({ page, playwright }) => {
  const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const api = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { 'x-h5-client': 'web' } });
  const auth = { Authorization: `Bearer ${(await adminLogin(api)).token}` };
  const tag = Date.now().toString(36);
  const host = `s${tag}.localhost:3000`;
  const site = { slug: `s-${tag}`, name: `Hill School ${tag}`, hosts: [host], status: 'active', profile: 'school', agreementRef: 'E2E-AGREEMENT-1', gameScope: 'all', reason: 'e2e school site' };
  expect((await api.post('/api/v1/admin/tenants', { headers: auth, data: { ...site, agreementRef: null } })).status()).toBe(400);
  expect((await api.post('/api/v1/admin/tenants', { headers: auth, data: site })).status()).toBe(201);
  try {
    await page.waitForTimeout(31_000); // site addresses refresh every 30 seconds
    await page.goto(`http://${host}/games`);
    await expect(page.locator('header .logo')).toContainText(site.name);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    const nav = page.getByRole('navigation', { name: /main/i });
    await expect(nav.getByRole('link', { name: 'All games' })).toBeVisible();
    await expect(nav.getByRole('link', { name: /Forums/ })).toHaveCount(0);
    for (const path of ['/forums', '/friends', '/store', '/premium']) expect((await page.goto(`http://${host}${path}`))?.status(), path).toBe(404);
    expect((await page.goto(`http://${host}/daily`))?.status()).toBe(200);
  } finally { await api.put(`/api/v1/admin/tenants/${site.slug}`, { headers: auth, data: { ...site, status: 'paused', reason: 'e2e done' } }); }
});

test('plain-language search, the Play Concierge, swipe to play and retro collections (SRC-012, INN-001, DIS-042, DIS-027)', async ({ page }) => {
  await page.goto('/search?q=relaxing%20puzzle%20games');
  const chips = page.getByTestId('understood-as');
  await expect(chips).toContainText('Mood: relax');
  await expect(chips).toContainText('Category: Puzzle');
  await expect(page.locator('main').getByRole('link', { name: /^Pair Bloom/ }).first()).toBeVisible();
  await chips.getByRole('link', { name: 'Remove Category: Puzzle' }).click();
  // The remaining chip becomes an ordinary filter the player can change.
  await expect(page).toHaveURL(/[?&]mood=relax/);
  expect(page.url()).not.toContain('category=');
  await page.goto('/search?q=relaxing%20puzzle%20games&exact=1');
  await expect(page.getByTestId('understood-as')).toHaveCount(0);

  await page.goto('/concierge');
  await page.getByLabel('What do you feel like playing?').fill('a relaxing puzzle');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByTestId('concierge-reply').first()).toContainText(/fit/);
  await expect(page.getByText(/Why: .*relax/).first()).toBeVisible();
  await page.getByLabel('What do you feel like playing?').fill('qwxz blorp');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByTestId('concierge-reply').first()).toContainText("I'm not sure");

  await page.goto('/swipe');
  const feed = page.getByTestId('swipe-feed');
  const first = feed.locator('article').first();
  await first.focus();
  const title1 = await first.locator('h2').textContent();
  await page.keyboard.press('ArrowDown');
  await expect(feed.locator('article').nth(1)).toBeFocused();
  const title2 = await feed.locator('article').nth(1).locator('h2').textContent();
  expect(title2).not.toBe(title1);
  await feed.locator('article').nth(1).getByRole('button', { name: /^▶ Play/ }).click();
  await feed.locator('article').nth(1).getByRole('button', { name: '▶ Play now' }).click();
  await expect(feed.locator('iframe[title$="game"]')).toHaveCount(1);

  await page.goto('/retro');
  await expect(page.getByTestId('retro-empty')).toBeVisible(); // nothing is licensed yet, so nothing is shown
});

test('after a practice run: coach tip, and adaptive help only with consent; yearbook, journey and replays (INN-009, PLY-031, INN-002, INN-003, INN-010)', async ({ page }) => {
  test.setTimeout(120_000);
  await registerIn(page, 'coach');
  await startGame(page, 'glowworm', 'Practice');
  const f = page.frameLocator('iframe[title$="game"]');
  const verified = page.getByText('✓ Verified score');
  await f.getByRole('button', { name: 'Play' }).click();
  await expect(verified).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('coach-tip')).toContainText('Coach:');
  await expect(page.getByTestId('adaptive-help')).toHaveCount(0); // no consent yet

  await page.goto('/profile?tab=privacy');
  await page.getByLabel(/Offer help when I'm stuck/).check();
  await expect(page.getByLabel(/Offer help when I'm stuck/)).toBeChecked();
  await startGame(page, 'glowworm', 'Practice');
  for (let i = 0; i < 3; i++) {
    if (i > 0) await page.getByRole('button', { name: 'Play again' }).click();
    await f.getByRole('button', { name: 'Play' }).click();
    await expect(verified).toBeVisible({ timeout: 20_000 });
  }
  await expect(page.getByTestId('adaptive-help')).toContainText('how-to');

  await page.goto('/yearbook');
  await page.getByRole('button', { name: 'Turn on my yearbook' }).click();
  await expect(page.getByRole('heading', { name: /in games$/ })).toBeVisible();
  await expect(page.getByTestId('yearbook')).toContainText('Glowworm');

  await page.goto('/journey');
  await expect(page.getByRole('link', { name: 'Glowworm' })).toBeVisible();

  await page.goto('/replays');
  await page.getByRole('button', { name: 'Share Glowworm replay' }).first().click();
  await expect(page.getByRole('status')).toContainText('Anyone with the link');
  const href = await page.getByRole('link', { name: 'Open' }).first().getAttribute('href');
  const anon = await page.context().browser()!.newContext();
  const p2 = await anon.newPage();
  await p2.goto(href!);
  await expect(p2.getByTestId('replay-view')).toContainText('The server replayed every move');
  await anon.close();
});

test('phone as controller: a big screen pairs a phone by code and its buttons reach the game (SOC-010)', async ({ page, browser }) => {
  await page.goto('/tv/play/glowworm');
  await page.getByRole('button', { name: '📱 Use a phone as a controller' }).click();
  const code = (await page.getByTestId('pad-code').textContent())!.trim();
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const frame = page.frameLocator('iframe[title$="game"]');
  await expect(frame.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 20_000 });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
  const phone = await phoneCtx.newPage();
  await phone.goto(`/pad/${code}`);
  await expect(phone.getByTestId('phone-pad')).toBeVisible();
  await expect(page.getByTestId('pad-pairing')).toContainText('Phone connected');
  // A (Space) presses the game's focused button, just like the keyboard. The big screen keeps focus on the game's Play button.
  await frame.getByRole('button', { name: 'Play' }).focus();
  await phone.getByRole('button', { name: 'A (Space)' }).dispatchEvent('pointerdown');
  await phone.getByRole('button', { name: 'A (Space)' }).dispatchEvent('pointerup');
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 25_000 });
  await phoneCtx.close();
});

test('React Native WebView: the site tells the app shell about pages and scores, and games play (PRF-006)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(() => { (window as unknown as { ReactNativeWebView: unknown; rnLog: string[] }).rnLog = []; (window as unknown as { ReactNativeWebView: { postMessage(s: string): void } }).ReactNativeWebView = { postMessage: (s: string) => (window as unknown as { rnLog: string[] }).rnLog.push(s) }; });
  const page = await ctx.newPage();
  await page.goto('/game/glowworm');
  await expect.poll(() => page.evaluate(() => (window as unknown as { rnLog: string[] }).rnLog.map((s) => JSON.parse(s)))).toContainEqual(expect.objectContaining({ protocol: 'joyloop-app/1', type: 'route', path: '/game/glowworm' }));
  expect(await page.evaluate(() => document.documentElement.dataset.native)).toBe('react-native');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: '▶ Play now' }).click();
  await page.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Play' }).click();
  await expect(page.getByText('✓ Verified score')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { rnLog: string[] }).rnLog.map((s) => JSON.parse(s).type))).toContain('score');
  await ctx.close();
});
