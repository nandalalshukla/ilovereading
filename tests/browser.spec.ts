import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test('production build runs browser capabilities on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/app#device');
  await expect(page.getByRole('heading', { name: 'PDF Reader Lab', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Check this browser' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'This browser' }).getByRole('status')).toHaveText('All checks finished.');
  await expect(page.locator('dd')).toHaveText(Array<string>(7).fill('Available'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

const pageStatus = (page: Page) => page.locator('.reflow-progress').getByRole('status');
const visit = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click();

async function lookUp(page: Page, word: string) {
  await visit(page, 'Dictionary');
  await page.getByLabel('Word', { exact: true }).fill(word);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: word, level: 3, exact: true })).toBeVisible();
}

test('an open book keeps its place while another view is used', async ({ page }) => {
  const opened: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('.pdf')) opened.push(request.url()); });
  await page.goto('/app#reader');
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
  const stage = page.getByRole('group', { name: 'Book text' });
  for (let turn = 0; turn < 3; turn += 1) {
    const before = await pageStatus(page).textContent();
    await stage.press('ArrowRight');
    await expect(pageStatus(page)).not.toHaveText(before ?? '');
  }
  const place = await pageStatus(page).textContent() ?? '';
  const text = () => page.locator('.reflow-page:not([inert])').allInnerTexts();
  const words = await text();
  expect(opened).toHaveLength(1);

  await lookUp(page, 'river');
  await expect(stage).toBeHidden();
  // Neither keys nor focus may reach the hidden book.
  await page.getByRole('heading', { name: 'Dictionary', level: 2 }).click();
  for (const key of ['ArrowRight', 'ArrowRight', 'End', ' ']) await page.keyboard.press(key);
  const visited = await page.evaluate(() => {
    const focusable = document.querySelectorAll<HTMLElement>('main [hidden] :is(button, input, [tabindex])');
    return [...focusable].filter((element) => { element.focus(); return document.activeElement === element; }).length;
  });
  expect(visited).toBe(0);
  await visit(page, 'Storage');
  await expect(page.getByLabel('Add a PDF')).toBeEnabled();

  await visit(page, 'Reader');
  await expect(pageStatus(page)).toHaveText(place);
  await expect.poll(text).toEqual(words);
  expect(opened).toHaveLength(1);
  await expect(page.getByRole('heading', { name: 'Dictionary', level: 2 })).toHaveCount(0);
  // The keys turn pages at once, without finding the book again.
  await expect(stage).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(pageStatus(page)).not.toHaveText(place);
});

test('returning to an open book does not move the window', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.goto('/app#reader');
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
  await page.evaluate(() => window.scrollTo(0, 40));
  const top = await page.evaluate(() => window.scrollY);
  // Clicking a link in the menu would scroll to the menu first.
  const go = (view: string) => page.evaluate((hash) => { window.location.hash = hash; }, view);
  await go('dictionary');
  await expect(page.getByLabel('Word', { exact: true })).toBeVisible();
  await go('reader');
  await expect(page.getByRole('group', { name: 'Book text' })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
});

test('the menu stays on one line on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/app');
  const tops = await page.getByRole('navigation', { name: 'Views' }).getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('a book that finishes opening in the background does not take the focus', async ({ page }) => {
  await page.goto('/app#reader');
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await visit(page, 'Dictionary');
  const word = page.getByLabel('Word', { exact: true });
  await word.fill('river');
  await expect(page.locator('.reflow-reader')).toBeAttached();
  await expect(word).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'river', level: 3, exact: true })).toBeVisible();

  await visit(page, 'Reader');
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
  await expect(page.locator('.reflow-page:not([inert])').first()).toContainText('The Lamplighter’s Ledger');
});

test('a dialog in the reader does not stay open over other views', async ({ page }) => {
  await page.goto('/app#reader');
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
  await page.getByRole('button', { name: 'Original' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => { window.location.hash = 'dictionary'; });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Word', { exact: true }).click();
  await expect(page.getByLabel('Word', { exact: true })).toBeFocused();
});

test('a book read by scrolling keeps its place too', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/app#reader');
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Text and layout' });
  await panel.getByRole('radio', { name: 'Scroll', exact: true }).check({ force: true });
  await panel.getByRole('button', { name: 'Close' }).click();
  const stage = page.getByRole('group', { name: 'Book text' });
  for (let turn = 0; turn < 4; turn += 1) {
    await stage.press('PageDown');
    await page.waitForTimeout(400);
  }
  /** The first paragraph in sight and where it stands. */
  const place = () => stage.evaluate((element) => {
    const { top } = element.getBoundingClientRect();
    const first = [...element.querySelectorAll('[data-block-id]')]
      .find((block) => block.getBoundingClientRect().bottom > top + 1);
    return { id: first?.getAttribute('data-block-id'), top: Math.round((first?.getBoundingClientRect().top ?? 0) - top) };
  });
  const before = await place();
  const status = await pageStatus(page).textContent() ?? '';
  expect(status).not.toMatch(/^Page 1 /);

  await lookUp(page, 'river');
  await visit(page, 'Reader');
  await expect(pageStatus(page)).toHaveText(status);
  await expect.poll(place).toEqual(before);
});
