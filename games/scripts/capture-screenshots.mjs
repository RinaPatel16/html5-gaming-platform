// Captures real screenshots of each built original game (GD-003) into games/media/<slug>/shot-N.png.
// Run after `pnpm --filter ./games build` with the games origin running (default http://localhost:4100).
// The images are genuine captures of our own games; nothing is mocked up.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const origin = process.env.GAMES_ORIGIN ?? 'http://localhost:4100';
const GAMES = [
  ['glowworm', 'landscape', 'Play'],
  ['pair-bloom', 'landscape', 'Bloom · 20'],
  ['sprint-sums', 'portrait', 'Start sprint'],
  ['reflex-lab', 'landscape', 'Start'],
  ['prism-breaker', 'portrait', 'Play'],
  ['mine-meadow', 'landscape', 'Small · 9×9', async (page) => { await page.locator('.mm button').nth(40).click(); }],
  ['orchard-merge', 'portrait', 'Plant the orchard', async (page) => { for (const k of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowDown']) { await page.keyboard.press(k); await page.waitForTimeout(80); } }],
  ['stack-four', 'landscape', 'Hard computer', async (page) => { for (const c of [3, 2, 4]) { await page.locator('.sf button').nth(c).click(); await page.waitForTimeout(700); } }],
];
const only = process.env.ONLY?.split(',');
const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : { channel: process.env.PW_CHANNEL ?? 'chrome' });
for (const [slug, orientation, startLabel, action] of GAMES) {
  if (only && !only.includes(slug)) continue;
  const viewport = orientation === 'portrait' ? { width: 420, height: 640 } : { width: 800, height: 500 };
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await page.goto(`${origin}/${slug}/index.html`);
  await page.waitForTimeout(800);
  const out = join(root, 'media', slug);
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: join(out, 'shot-1.png') });
  const btn = startLabel ? page.getByRole('button', { name: startLabel }) : page.locator('#app button').first();
  if (await btn.count()) {
    try { await btn.first().click({ timeout: 3000 }); } catch { await page.mouse.click(viewport.width / 2, viewport.height / 2); }
    await page.waitForTimeout(600);
    if (action) await action(page);
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, 'shot-2.png') });
  }
  await page.close();
  console.log(`captured ${slug}`);
}
await browser.close();
