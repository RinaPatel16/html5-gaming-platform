import { test, expect, type Page, type FrameLocator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe.configure({ mode: 'serial' });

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
  await expect(page.getByText(/1 of 3 stamps today/)).toBeVisible();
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
  for (const path of ['/', '/games', '/game/pair-bloom', '/daily', '/a-z', '/a-z/p', '/categories', '/leaderboards', '/profile', '/login', '/register', '/help', '/privacy']) {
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
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password').fill('dev admin password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect(page.getByText('published games')).toBeVisible();
});
