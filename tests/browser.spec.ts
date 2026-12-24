import { expect, test } from '@playwright/test';

test('production build runs browser capabilities on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/app#device');
  await expect(page.getByRole('heading', { name: 'PDF Reader Lab', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Run browser checks' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Browser checks complete.');
  await expect(page.locator('dd')).toHaveText(Array<string>(7).fill('Available'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
