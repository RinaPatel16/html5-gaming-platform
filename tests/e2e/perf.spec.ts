import { test, expect, type Page } from '@playwright/test';

/**
 * Core Web Vitals budget (PRF-002): LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms, measured in the browser with the
 * standard PerformanceObserver entry types on a production build. Lab numbers on this machine, not field data.
 * Chromium only: Firefox and WebKit do not expose largest-contentful-paint / layout-shift entries.
 */
const PAGES = ['/', '/games', '/game/pair-bloom', '/daily', '/leaderboards', '/collections'];

async function vitals(page: Page) {
  return page.evaluate(() => new Promise<{ lcp: number; cls: number }>((resolve) => {
    let lcp = 0, cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) lcp = Math.max(lcp, e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    setTimeout(() => resolve({ lcp, cls }), 1500);
  }));
}

test.describe('Core Web Vitals budget', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'LCP and layout-shift entries are Chromium-only');
  for (const path of PAGES) {
    test(`LCP and CLS within budget on ${path}`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'load' });
      const v = await vitals(page);
      console.log(`[cwv] ${path} LCP=${Math.round(v.lcp)}ms CLS=${v.cls.toFixed(3)}`);
      expect(v.lcp).toBeGreaterThan(0);
      expect(v.lcp).toBeLessThanOrEqual(2500);
      expect(v.cls).toBeLessThanOrEqual(0.1);
    });
  }

  test('interaction to next paint within budget for common actions', async ({ page }) => {
    await page.goto('/games');
    await page.evaluate(() => {
      (window as unknown as { __inp: number }).__inp = 0;
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as (PerformanceEntry & { interactionId?: number })[]) if (e.interactionId) (window as unknown as { __inp: number }).__inp = Math.max((window as unknown as { __inp: number }).__inp, e.duration);
      }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
    });
    await page.getByRole('button', { name: 'Display and accessibility settings' }).click();
    await page.getByRole('button', { name: 'Dark' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const inp = await page.evaluate(() => (window as unknown as { __inp: number }).__inp);
    console.log(`[cwv] /games INP=${Math.round(inp)}ms`);
    expect(inp).toBeLessThanOrEqual(200);
  });
});
