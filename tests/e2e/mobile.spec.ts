import { test, expect } from '@playwright/test';

test('mobile: bottom navigation, no sidebar, game fits the screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /Games/ }).click();
  await expect(page).toHaveURL(/\/games/);
  await page.goto('/game/prism-breaker');
  await page.getByRole('button', { name: '▶ Play now' }).click();
  const box = await page.locator('.player').boundingBox();
  const vp = page.viewportSize()!;
  expect(box!.width).toBeLessThanOrEqual(vp.width);
  await expect(page.frameLocator('iframe[title$="game"]').getByRole('button', { name: 'Play' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
