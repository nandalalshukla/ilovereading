import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const novel = fileURLToPath(new URL('../apps/web/public/fixtures/novel.pdf', import.meta.url));

const shownPages = (page: Page) => page.locator('.reflow-page:not([inert])');
const stage = (page: Page) => page.getByRole('group', { name: 'Book text' });
const pageStatus = (page: Page) => page.locator('.reflow-progress').getByRole('status');
const message = (page: Page) => page.locator('.reflow-message');
const marks = (page: Page) => page.locator('.reflow-page:not([inert]) mark');

async function openSample(page: Page, name: 'Sample novel' | 'Sample two-column paper' = 'Sample novel') {
  await page.goto('/app#reader');
  await page.getByRole('button', { name }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
}

async function changeText(page: Page, change: (panel: Locator) => Promise<void>) {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Text and layout' });
  await change(panel);
  await panel.getByRole('button', { name: 'Close' }).click();
}

/** Radio inputs sit invisibly over their labels. */
const choose = (panel: Locator, name: string) => panel.getByRole('radio', { name, exact: true }).check({ force: true });

/** Client box of a phrase on the pages the reader can see. */
async function phraseBox(page: Page, phrase: string) {
  const box = await page.evaluate((wanted) => {
    for (const element of document.querySelectorAll('[data-block-id]')) {
      if (element.closest('[inert]')) continue;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const at = node.data.indexOf(wanted);
        if (at === -1) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, top, bottom, middle: (top + bottom) / 2 };
      }
    }
    return null;
  }, phrase);
  if (!box) throw new Error(`“${phrase}” is not on a visible page`);
  return box;
}

async function selectWithMouse(page: Page, first: string, last: string) {
  const from = await phraseBox(page, first);
  const to = await phraseBox(page, last);
  await page.mouse.move(from.left + 1, from.middle);
  await page.mouse.down();
  await page.mouse.move(to.right - 1, to.middle, { steps: 6 });
  await page.mouse.up();
}

/** First words of the first visible page. */
const firstWords = (page: Page) => shownPages(page).first().locator('[data-block-id]').first()
  .evaluate((element) => element.textContent.trim().slice(0, 24));

/** Numbered eight-line paragraphs, about 715 words a page, set in Helvetica. */
function longPdf(pageCount: number) {
  const vocabulary = 'the lamp burned low while rain crossed harbour and nobody on that narrow street spoke of ledger or tide until morning came again'.split(' ');
  let word = 0;
  const pages = Array.from({ length: pageCount }, (_, page) => {
    const lines = Array.from({ length: 48 }, (_, line) => {
      const isStart = line % 8 === 0;
      const isEnd = line % 8 === 7;
      let text = isStart ? `Page ${page + 1} part ${line / 8 + 1}` : vocabulary[(word += 7) % vocabulary.length]!;
      while (text.length < (isEnd ? 40 : isStart ? 82 : 86)) text += ` ${vocabulary[(word += 7) % vocabulary.length]!}`;
      return `BT /F1 11 Tf ${isStart ? 66 : 50} ${740 - line * 14} Td (${text}${isEnd ? '.' : ''}) Tj ET`;
    });
    return lines.join('\n');
  });
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((content, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f\r\n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n\r\n`).join('');
  pdf += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

type LayoutTiming = { duration: number; pages: number; blocks: number; busy: number; longest: number };
const layoutTimings = (page: Page) => page.evaluate(() => performance.getEntriesByName('reflow-layout')
  .map((entry) => ({ duration: entry.duration, ...(entry as PerformanceMeasure).detail as Omit<LayoutTiming, 'duration'> })));

test.describe('reading a local PDF as a book', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('a mouse highlight survives font, spacing, layout and window changes', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
    const external: string[] = [];
    await page.context().route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await page.goto('/app#reader');
    await page.getByLabel('Open a PDF').setInputFiles(novel);
    await expect(pageStatus(page)).toContainText('Pages 1–2');

    const quote = 'dark one stood at the corner of Tallow Street, where the pavement dipped';
    await selectWithMouse(page, 'dark one stood', 'pavement dipped');
    const menu = page.getByRole('toolbar', { name: 'Selected text' });
    await expect(menu).toBeVisible();
    await menu.getByRole('button', { name: 'Highlight' }).click();
    await expect(message(page)).toHaveText('Highlighted.');
    await expect(menu).toBeHidden();
    await expect(marks(page)).toHaveText([quote]);

    await changeText(page, async (panel) => {
      await panel.getByRole('button', { name: 'Larger text' }).click();
      await panel.getByRole('button', { name: 'Larger text' }).click();
      await choose(panel, 'Sans');
      await choose(panel, 'Open');
      await choose(panel, 'Dark');
    });
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(pageStatus(page)).toContainText('Page 1 of');
    const wholeHighlight = async () => {
      const parts: string[] = [];
      for (let turn = 0; turn < 4 && parts.join('').length < quote.length; turn += 1) {
        parts.push(...await marks(page).allTextContents());
        if (parts.join('').length < quote.length) await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
      }
      return parts.join('');
    };
    expect(await wholeHighlight()).toBe(quote);

    await page.getByRole('button', { name: 'Highlights (1)' }).click();
    const panel = page.getByRole('region', { name: 'Highlights' });
    await expect(panel).toContainText('Kept only until you close or reload this tab.');
    await panel.getByRole('button', { name: 'Go to' }).click();
    await marks(page).first().click();
    await page.getByRole('button', { name: 'Remove highlight' }).click();
    await expect(marks(page)).toHaveCount(0);
    expect(external).toEqual([]);
  });

  test('a selection can cross paragraphs and facing pages, and copies as clean text', async ({ page }) => {
    await openSample(page);
    await selectWithMouse(page, 'brass door', 'chandler’s shop.');
    const copied = await page.evaluate(() => {
      // Read from the event, because a test must not overwrite the real clipboard.
      let text = '';
      const event = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData: (_type: string, value: string) => { text = value; } } });
      document.querySelector('.reflow-stage [data-block-id]')!.dispatchEvent(event);
      return text;
    });
    expect(copied).toBe('brass door afterwards.\n\n“You are late,” said a voice from the step of the chandler’s shop.');
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    await expect(marks(page)).toHaveText(['brass door afterwards.', '“You are late,” said a voice from the step of the chandler’s shop.']);
    await expect(page.getByRole('button', { name: 'Highlights (1)' })).toBeVisible();
  });

  test('the reading position is an anchor and does not drift', async ({ page }) => {
    await openSample(page);
    for (let turn = 0; turn < 3; turn += 1) await page.getByRole('button', { name: 'Next' }).click();
    await expect(pageStatus(page)).toContainText('Pages 7–8');
    await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
    const words = await firstWords(page);

    await changeText(page, async (panel) => {
      for (let step = 0; step < 4; step += 1) await panel.getByRole('button', { name: 'Larger text' }).click();
      await choose(panel, 'Sans');
    });
    await expect(shownPages(page).filter({ hasText: words }).first()).toBeVisible();
    await page.setViewportSize({ width: 420, height: 800 });
    await expect(pageStatus(page)).toContainText(/Page \d+ of/);
    await expect(shownPages(page).filter({ hasText: words })).toHaveCount(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await changeText(page, (panel) => choose(panel, 'Scroll'));
    const box = await phraseBox(page, words);
    const area = (await stage(page).boundingBox())!;
    expect(box.top).toBeGreaterThanOrEqual(area.y);
    expect(box.bottom).toBeLessThan(area.y + 120);

    await changeText(page, async (panel) => {
      await choose(panel, 'Auto');
      await choose(panel, 'Serif');
      for (let step = 0; step < 4; step += 1) await panel.getByRole('button', { name: 'Smaller text' }).click();
    });
    await expect(pageStatus(page)).toContainText('Pages 7–8');
    expect(await firstWords(page)).toBe(words);
  });

  test('page turns can be cancelled, reversed and clicked, and never run under a selection', async ({ page }) => {
    await openSample(page);
    const turning = page.locator('.reflow-book[data-turning]');
    await stage(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(turning).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(turning).toHaveCount(0);
    await expect(pageStatus(page)).toContainText('Pages 1–2');

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(pageStatus(page)).toContainText('Pages 5–6');
    await page.keyboard.press('Home');
    await expect(pageStatus(page)).toContainText('Pages 1–2');

    const area = (await stage(page).boundingBox())!;
    await page.mouse.click(area.x + area.width - 24, area.y + area.height / 2);
    await expect(pageStatus(page)).toContainText('Pages 3–4');
    await expect(turning).toHaveCount(0);
    await page.mouse.click(area.x + 24, area.y + area.height / 2);
    await expect(pageStatus(page)).toContainText('Pages 1–2');
    await expect(turning).toHaveCount(0);

    await selectWithMouse(page, 'dark one', 'corner of');
    await expect(page.getByRole('toolbar', { name: 'Selected text' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.mouse.click(area.x + area.width - 24, area.y + area.height / 2);
    await expect(page.getByRole('toolbar', { name: 'Selected text' })).toBeHidden();
    await expect(turning).toHaveCount(0);
    await expect(pageStatus(page)).toContainText('Pages 1–2');
  });

  test('text can be selected, highlighted and removed with the keyboard alone', async ({ page }) => {
    await openSample(page);
    await stage(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.reflow-keys')).toContainText('Hold Shift to select more');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('Lamplighter’s Ledger');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(marks(page)).toHaveText(['Lamplighter’s Ledger']);
    await expect(stage(page)).toBeFocused();
    await expect(pageStatus(page)).toContainText('Pages 1–2');

    await page.getByRole('button', { name: 'Highlights (1)' }).press('Enter');
    await page.getByRole('region', { name: 'Highlights' }).getByRole('button', { name: 'Remove' }).press('Enter');
    await expect(marks(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('pictures come from the source page, which shows the same highlight', async ({ page }) => {
    await openSample(page, 'Sample two-column paper');
    await selectWithMouse(page, 'lose their shape', 'stay wet');
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    await page.getByRole('button', { name: 'View original page', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Original page 1 of 2' });
    const overlay = dialog.locator('.reflow-source-highlight');
    await expect(overlay.first()).toBeVisible();
    // The highlight has to lie on printed words, not beside them.
    const ink = await dialog.locator('.reflow-source-page').evaluate((element) => {
      const canvas = element.querySelector('canvas')!;
      const box = canvas.getBoundingClientRect();
      const context = canvas.getContext('2d')!;
      return [...element.querySelectorAll('.reflow-source-highlight')].map((mark) => {
        const area = mark.getBoundingClientRect();
        const scale = canvas.width / box.width;
        const { data } = context.getImageData(
          (area.left - box.left) * scale, (area.top - box.top) * scale, area.width * scale, area.height * scale,
        );
        let dark = 0;
        for (let index = 0; index < data.length; index += 4) if (data[index]! < 128) dark += 1;
        return dark / (data.length / 4);
      });
    });
    for (const share of ink) expect(share).toBeGreaterThan(0.05);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'View original page', exact: true })).toBeFocused();

    await page.getByRole('button', { name: 'Next' }).click();
    const table = shownPages(page).getByRole('img', { name: /Table from PDF page \d, shown as a picture/ });
    await expect(table).toBeVisible();
    await expect.poll(() => table.evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      return data.some((value, index) => index % 4 === 0 && value < 128 && data[index + 3] === 255);
    })).toBe(true);
    await page.getByRole('button', { name: 'Notes' }).click();
    await expect(page.getByRole('region', { name: 'About this text' })).toContainText('shown as a picture of the original');
  });

  test('a long book stays responsive and mounts only nearby pages', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/app#reader');
    await page.getByLabel('Open a PDF').setInputFiles({ name: 'long.pdf', mimeType: 'application/pdf', buffer: longPdf(140) });
    await expect(pageStatus(page)).toContainText('Pages 1–2', { timeout: 90_000 });
    const words = await page.locator('.reflow-progress').textContent();
    await stage(page).focus();
    await page.keyboard.press('End');
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await expect(shownPages(page).last()).toContainText('Page 140 part 6');
    expect(await page.locator('.reflow-page').count()).toBeLessThanOrEqual(6);
    const last = await firstWords(page);

    await page.evaluate(() => {
      const state = window as unknown as { longestFrame: number };
      state.longestFrame = 0;
      let previous = performance.now();
      const watch = (now: number) => {
        state.longestFrame = Math.max(state.longestFrame, now - previous);
        previous = now;
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    await changeText(page, async (panel) => { await panel.getByRole('button', { name: 'Larger text' }).click(); });
    await expect.poll(async () => (await layoutTimings(page)).length).toBeGreaterThan(1);
    await expect(shownPages(page).filter({ hasText: last }).first()).toBeVisible();
    const longestFrame = await page.evaluate(() => (window as unknown as { longestFrame: number }).longestFrame);
    const timings = await layoutTimings(page);
    test.info().annotations.push({ type: 'timing', description: JSON.stringify({ words, timings, longestFrame }) });
    console.log('long book', JSON.stringify({ words, timings, longestFrame }));
    expect(longestFrame).toBeLessThan(1000);
  });

  test('says what went wrong with an unreadable file and recovers', async ({ page }) => {
    await page.goto('/app#reader');
    await page.getByLabel('Open a PDF').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
    await expect(page.getByRole('alert')).toHaveText('The selected file has no PDF header.');
    await page.getByRole('button', { name: 'Sample novel' }).click();
    await expect(pageStatus(page)).toContainText('Pages 1–2');
  });
});

test.describe('reduced motion', () => {
  test.use({ viewport: { width: 1280, height: 800 }, contextOptions: { reducedMotion: 'reduce' } });

  test('pages change at once and the setting explains why', async ({ page }) => {
    await openSample(page);
    await page.evaluate(() => {
      const state = window as unknown as { turned: boolean };
      new MutationObserver((records) => {
        if (records.some(({ target }) => (target as HTMLElement).dataset.turning !== undefined)) state.turned = true;
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-turning'] });
    });
    await stage(page).press('ArrowRight');
    await expect(pageStatus(page)).toContainText('Pages 3–4');
    expect(await page.evaluate(() => (window as unknown as { turned?: boolean }).turned)).toBeUndefined();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Text and layout' });
    await expect(panel.getByRole('radio', { name: 'Instant' })).toBeChecked();
    await expect(panel.getByRole('radio', { name: 'Animated' })).toBeDisabled();
    await expect(panel).toContainText('Your device asks for reduced motion');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test('swipes turn pages but never under a selection, and nothing overflows', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium lets a test send raw touches.');
    await openSample(page);
    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y = 400) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: x === undefined ? [] : [{ x, y }],
    });
    const swipe = async (from: number, to: number) => {
      await touch('touchStart', from);
      for (let step = 1; step <= 6; step += 1) await touch('touchMove', from + (to - from) * step / 6);
    };
    const turning = page.locator('.reflow-book[data-turning]');

    await swipe(300, 80);
    await expect(turning).toHaveCount(1);
    await touch('touchEnd');
    await expect(pageStatus(page)).toContainText('Page 2 of');
    await expect(turning).toHaveCount(0);

    // A tap straight after a swipe has to work.
    await page.getByRole('button', { name: 'Notes' }).tap();
    await page.getByRole('region', { name: 'About this text' }).getByRole('button', { name: 'Close' }).tap();

    // Dragged out and back again, which must not turn the page.
    await swipe(300, 150);
    await touch('touchMove', 295);
    await page.waitForTimeout(400);
    await touch('touchEnd');
    await expect(turning).toHaveCount(0);
    await expect(pageStatus(page)).toContainText('Page 2 of');

    await swipe(80, 300);
    await touch('touchEnd');
    await expect(pageStatus(page)).toContainText('Page 1 of');
    await expect(turning).toHaveCount(0);

    // Headless browsers have no long-press selection, so a tap is followed by what the system would set.
    const word = await phraseBox(page, 'counted');
    await touch('touchStart', (word.left + word.right) / 2, word.middle);
    await touch('touchEnd');
    await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reflow-page:not([inert]) [data-block-id]')]
        .find((element) => element.textContent.includes('counted'))!;
      const start = paragraph.textContent.indexOf('counted');
      getSelection()!.setBaseAndExtent(paragraph.firstChild!, start, paragraph.firstChild!, start + 'counted'.length);
    });
    const menu = page.getByRole('toolbar', { name: 'Selected text' });
    await expect(menu).toBeVisible();
    expect((await menu.boundingBox())!.y).toBeGreaterThan(word.bottom);
    await swipe(300, 80);
    await touch('touchEnd');
    await expect(turning).toHaveCount(0);
    await expect(pageStatus(page)).toContainText('Page 1 of');
    // The browser keeps swipes over a selection, and then ignores taps for about a second.
    await page.waitForTimeout(1500);
    await menu.getByRole('button', { name: 'Highlight' }).tap();
    await expect(marks(page)).toHaveText(['counted']);

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await changeText(page, async (panel) => {
      for (let step = 0; step < 5; step += 1) await panel.getByRole('button', { name: 'Larger text' }).click();
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});

test('reads scanned pages with OCR and places them with the digital text', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app#reader');
  await page.getByLabel('Open a PDF').setInputFiles(
    fileURLToPath(new URL('../apps/web/public/fixtures/mixed-scan.pdf', import.meta.url)),
  );
  await expect(pageStatus(page)).toContainText(/Pages? 1/, { timeout: 45_000 });
  await changeText(page, (panel) => choose(panel, 'Scroll'));
  const phrases = (await stage(page).innerText()).match(/The station is open|THE RIVER IS CALM|THE BRIDGE IS CLEAR|Field notes/g);
  const scan = ['THE RIVER IS CALM', 'THE BRIDGE IS CLEAR'];
  expect(phrases).toEqual(['The station is open', ...scan, 'Field notes', ...scan]);
});
