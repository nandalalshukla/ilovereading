import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { writePdf } from './reflow-pdf';

const novel = fileURLToPath(new URL('../apps/web/public/fixtures/novel.pdf', import.meta.url));

const shownPages = (page: Page) => page.locator('.reflow-page:not([inert])');
const stage = (page: Page) => page.getByRole('group', { name: 'Book text' });
const pageStatus = (page: Page) => page.locator('.reflow-progress').getByRole('status');
const message = (page: Page) => page.locator('.reflow-message');
const marks = (page: Page) => page.locator('.reflow-page:not([inert]) mark');

async function openSample(page: Page, name: 'Sample novel' | 'Sample two-column paper' = 'Sample novel') {
  // A new document each time, because the app keeps its open book when only the view changes.
  await page.goto('about:blank');
  await page.goto('/app#reader');
  await page.getByRole('button', { name }).click();
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
}

async function openFixture(page: Page, name: string) {
  await page.goto('about:blank');
  await page.goto('/app#reader');
  await page.getByLabel('Open a PDF').setInputFiles(fixture(name));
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

/** What copying the selection would put on the clipboard. */
const copiedText = (page: Page) => page.evaluate(() => {
  // Read from the event, because a test must not overwrite the real clipboard.
  let text = '';
  const event = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { setData: (_type: string, value: string) => { text = value; } } });
  document.querySelector('.reflow-stage [data-block-id]')!.dispatchEvent(event);
  return text;
});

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
  return writePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((content, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]),
  ]);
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
    expect(await copiedText(page)).toBe('brass door afterwards.\n\n“You are late,” said a voice from the step of the chandler’s shop.');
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
    await page.getByRole('button', { name: 'About' }).click();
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
    await expect(pageStatus(page)).toContainText('PDF page 140');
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
    await expect(page.getByRole('alert')).toHaveText('This file is not a PDF.');
    await page.getByRole('button', { name: 'Sample novel' }).click();
    await expect(pageStatus(page)).toContainText('Pages 1–2');
  });
});

test('offers the original pages when the PDF opens but its text cannot be prepared', async ({ page }) => {
  await page.goto('/app#reader');
  // The part of the app that prepares the text does not arrive.
  await page.route('**/assets/recognize-page*', (route) => route.abort());
  await page.getByLabel('Open a PDF').setInputFiles(fixture('two-column.pdf'));
  await expect(page.getByRole('alert')).toHaveText('The PDF opened, but its text could not be prepared for reading as a book. You can still read the original pages.');
  expect(await hasFocus(page)).toBe(true);
  const button = page.getByRole('button', { name: 'View original pages' });
  await button.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Original page 1 of 2' });
  await expect.poll(() => dialog.getByRole('img').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.some((value, index) => index % 4 === 0 && value < 128 && data[index + 3] === 255);
  })).toBe(true);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'Original page 2 of 2' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
});

test('says that a file is damaged when it cannot be opened at all', async ({ page }) => {
  await page.goto('/app#reader');
  await page.getByLabel('Open a PDF').setInputFiles(fixture('corrupt.pdf'));
  await expect(page.getByRole('alert')).toHaveText('This PDF is damaged or incomplete, so it could not be opened. Try another copy of the file.');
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
    await page.getByRole('button', { name: 'About' }).tap();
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
    const word = await phraseBox(page, 'testing');
    await touch('touchStart', (word.left + word.right) / 2, word.middle);
    await touch('touchEnd');
    await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reflow-page:not([inert]) [data-block-id]')]
        .find((element) => element.textContent.includes('testing'))!;
      const start = paragraph.textContent.indexOf('testing');
      getSelection()!.setBaseAndExtent(paragraph.firstChild!, start, paragraph.firstChild!, start + 'testing'.length);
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
    await expect(marks(page)).toHaveText(['testing']);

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
    fixture('mixed-scan.pdf'),
  );
  await expect(pageStatus(page)).toContainText(/Pages? 1/, { timeout: 45_000 });
  await changeText(page, (panel) => choose(panel, 'Scroll'));
  const phrases = (await stage(page).innerText()).match(/The station is open|THE RIVER IS CALM|THE BRIDGE IS CLEAR|Field notes/g);
  const scan = ['THE RIVER IS CALM', 'THE BRIDGE IS CLEAR'];
  expect(phrases).toEqual(['The station is open', ...scan, 'Field notes', ...scan]);
});

const fixture = (name: string) => fileURLToPath(new URL(`../apps/web/public/fixtures/${name}`, import.meta.url));
const hasFocus = (page: Page) => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body);
const textPanel = (page: Page) => page.getByRole('region', { name: 'Text and layout' });

/** Holds every animation at a chosen time, so that a frame in the middle of a turn can be examined. */
async function holdFrames(page: Page) {
  await page.evaluate(() => {
    const state = window as unknown as { frames: FrameRequestCallback[]; showFrame: (time: number) => void };
    state.frames = [];
    window.requestAnimationFrame = (callback) => state.frames.push(callback);
    state.showFrame = (time) => state.frames.splice(0).forEach((callback) => callback(time));
  });
  return (time: number) => page.evaluate((at) => (window as unknown as { showFrame: (time: number) => void }).showFrame(at), time);
}

test.describe('keyboard and focus', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('arrow keys turn pages right after opening, and focus never falls to the page body', async ({ page }) => {
    await openSample(page);
    await expect(stage(page)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(pageStatus(page)).toContainText('Pages 3–4');

    const next = page.getByRole('button', { name: 'Next' });
    await next.focus();
    for (let turn = 0; turn < 12 && await next.getAttribute('aria-disabled') === null; turn += 1) {
      await page.keyboard.press('Enter');
      await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
      expect(await hasFocus(page)).toBe(true);
    }
    await expect(next).toBeDisabled();
    await expect(next).toBeFocused();
    const last = await pageStatus(page).textContent();
    await page.keyboard.press('Enter');
    await expect(pageStatus(page)).toHaveText(last!);

    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const larger = textPanel(page).getByRole('button', { name: 'Larger text' });
    await larger.focus();
    for (let step = 0; step < 9; step += 1) await page.keyboard.press('Enter');
    await expect(larger).toBeDisabled();
    await expect(larger).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(textPanel(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Text', exact: true })).toBeFocused();
  });

  test('removing highlights moves the focus to the next one and then to Close', async ({ page }) => {
    await openSample(page);
    for (const [first, last] of [['Oriel Vance', 'counted lamps'], ['dark one', 'corner of']] as const) {
      await selectWithMouse(page, first, last);
      await page.getByRole('button', { name: 'Highlight', exact: true }).click();
      await expect(stage(page)).toBeFocused();
    }
    await page.getByRole('button', { name: 'Highlights (2)' }).click();
    const panel = page.getByRole('region', { name: 'Highlights' });
    await panel.getByRole('button', { name: 'Remove' }).first().press('Enter');
    await expect(panel.getByRole('button', { name: 'Remove' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused();
  });

  test('a link on a page gives the focus back when its page turns or is laid out again', async ({ page }) => {
    await openSample(page, 'Sample two-column paper');
    await page.getByRole('button', { name: 'Next' }).click();
    const link = shownPages(page).getByRole('button', { name: /View original page \d/ }).first();
    await expect(link).toBeVisible();
    await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
    await link.focus();
    await page.keyboard.press('ArrowRight');
    await expect(stage(page)).toBeFocused();
    await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
    await link.focus();
    await page.setViewportSize({ width: 620, height: 800 });
    await expect(stage(page)).toBeFocused();

    await page.getByRole('button', { name: 'View original page', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Next' }).press('Enter');
    await expect(dialog).toContainText('Original page 2 of 2');
    expect(await hasFocus(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await hasFocus(page)).toBe(true);
  });

  test('the focus outline stands out on every paper in both colour schemes', async ({ page }) => {
    await openSample(page);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const tone of ['Light', 'Sepia', 'Dark']) {
        await changeText(page, (panel) => choose(panel, tone));
        await stage(page).focus();
        await page.keyboard.press('Shift');
        const contrasts = await page.evaluate(() => {
          const luminance = (color: string) => {
            const [red, green, blue] = color.match(/[\d.]+/g)!.map(Number).map((value) => (
              value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4
            ));
            return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
          };
          const area = document.querySelector('.reflow-stage')!;
          const outline = luminance(getComputedStyle(area, '::after').borderTopColor);
          return [area, document.querySelector('.reflow-page')!].map((element) => {
            const back = luminance(getComputedStyle(element).backgroundColor);
            return (Math.max(outline, back) + 0.05) / (Math.min(outline, back) + 0.05);
          });
        });
        for (const contrast of contrasts) expect(contrast, `${tone} paper, ${colorScheme} scheme`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('the focus outline is drawn on top of the paper on every side', async ({ page }) => {
    // On a phone the paper reaches the edges of the reading area.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/app#reader');
    await page.getByRole('button', { name: 'Sample novel' }).press('Enter');
    await expect(pageStatus(page)).toContainText('Page 1');
    await expect(stage(page)).toBeFocused();
    const box = (await stage(page).boundingBox())!;
    const png = await page.screenshot({ clip: box });
    const sides = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const { width, height } = image;
      const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [[width / 2, 1], [width - 2, height / 2], [width / 2, height - 2], [1, height / 2]]
        .map(([x, y]) => [...context.getImageData(x!, y!, 1, 1).data.slice(0, 3)]);
    }, [...png]);
    expect(sides).toEqual(Array(4).fill([0x1d, 0x5f, 0x5a]));
  });

  test('the original page opens ready to be scrolled', async ({ page }) => {
    await openSample(page);
    await page.getByRole('button', { name: 'Original' }).press('Enter');
    const dialog = page.getByRole('dialog', { name: /^Original page 1 of / });
    const area = dialog.locator('.reflow-source-scroll');
    await expect(area).toBeFocused();
    await dialog.getByRole('button', { name: 'Enlarge' }).click();
    await area.focus();
    await expect.poll(async () => {
      await page.keyboard.press('ArrowDown');
      return area.evaluate(({ scrollTop }) => scrollTop);
    }).toBeGreaterThan(0);
  });

  test('copying says what happened, and a failure stays until it is dismissed', async ({ page }) => {
    await openSample(page);
    await page.evaluate(() => {
      const state = window as unknown as { blocked: boolean };
      state.blocked = true;
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => (state.blocked ? Promise.reject(new Error('blocked')) : Promise.resolve()) },
      });
    });
    await selectWithMouse(page, 'dark one', 'corner of');
    await page.getByRole('button', { name: 'Copy' }).click();
    const toast = page.locator('.reflow-toast');
    await expect(toast).toHaveAttribute('data-kind', 'problem');
    await expect(message(page)).toHaveText('The browser blocked copying. Use its own copy command instead.');
    await page.waitForTimeout(3500);
    await expect(toast).toHaveAttribute('data-kind', 'problem');
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect(message(page)).toHaveText('');
    await expect(stage(page)).toBeFocused();

    await page.evaluate(() => { (window as unknown as { blocked: boolean }).blocked = false; });
    await selectWithMouse(page, 'dark one', 'corner of');
    await page.getByRole('button', { name: 'Copy' }).click();
    await expect(message(page)).toHaveText('Copied.');
    await expect(toast).toHaveAttribute('data-kind', 'brief');
    await expect(message(page)).toHaveText('', { timeout: 5000 });
  });
});

test.describe('how a book looks', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a turning leaf casts a shadow, is never cut off and only moves on the compositor', async ({ page }) => {
    await openSample(page);
    const showFrame = await holdFrames(page);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.reflow-cast')).toHaveCount(1);
    await showFrame(1000);
    await page.evaluate(() => {
      const state = window as unknown as { written: Set<string> };
      state.written = new Set();
      new MutationObserver((records) => records.forEach(({ attributeName, target }) => {
        if (attributeName !== 'style') state.written.add(attributeName!);
        else for (const name of (target as HTMLElement).style) state.written.add(name);
      })).observe(document.querySelector('.reflow-book')!, { subtree: true, attributes: true });
    });
    const area = (await stage(page).boundingBox())!;
    for (const time of [90, 150, 205, 215, 270, 340]) {
      await showFrame(1000 + time);
      const { leaves, shadow, edge } = await page.evaluate(() => {
        const cast = document.querySelector('.reflow-cast')!;
        const box = cast.getBoundingClientRect();
        return {
          leaves: [...document.querySelectorAll('[data-leaf]')].map((leaf) => {
            const { top, bottom, left, right } = leaf.getBoundingClientRect();
            return { top, bottom, left, right };
          }),
          shadow: Number(getComputedStyle(cast).opacity),
          edge: (box.left + box.right) / 2,
        };
      });
      expect(leaves).toHaveLength(2);
      for (const leaf of leaves) {
        expect(leaf.top).toBeGreaterThanOrEqual(area.y);
        expect(leaf.bottom).toBeLessThanOrEqual(area.y + area.height);
        expect(Math.min(Math.abs(leaf.left - edge), Math.abs(leaf.right - edge))).toBeLessThan(1.5);
      }
      expect(shadow).toBeGreaterThan(0.4);
    }
    // Inline sizes set by React stay in the style attribute, so only the changing names are compared.
    const written = await page.evaluate(() => [...(window as unknown as { written: Set<string> }).written]);
    expect(written).not.toContain('--shade');
    expect(written).toEqual(expect.arrayContaining(['transform', 'opacity']));
    await showFrame(2000);
    await expect(pageStatus(page)).toContainText('Pages 3–4');
  });

  test('lines on facing pages are level, and chapters start on a new page', async ({ page }) => {
    for (const [name, spreads] of [['Sample novel', 6], ['Sample two-column paper', 3]] as const) {
      await openSample(page, name);
      for (let spread = 0; spread < spreads; spread += 1) {
        const offsets = await page.evaluate(() => {
          const line = parseFloat(getComputedStyle(document.querySelector('.reflow-page-text')!).lineHeight);
          return [...document.querySelectorAll('.reflow-page:not([inert])')].flatMap((shown) => {
            const top = shown.querySelector('.reflow-page-text')!.getBoundingClientRect().top;
            return [...shown.querySelectorAll('.reflow-paragraph, .reflow-listItem')].map((element) => {
              const distance = element.getBoundingClientRect().top - top;
              return Math.abs(distance / line - Math.round(distance / line)) * line;
            });
          });
        });
        expect(Math.max(0, ...offsets)).toBeLessThan(0.6);
        for (const chapter of await shownPages(page).getByRole('heading', { name: /^Chapter/ }).all()) {
          expect(await chapter.evaluate((element) => element.previousElementSibling)).toBeNull();
        }
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
      }
    }
  });

  test('captions stay between a picture and its link, and an equation keeps one row', async ({ page }) => {
    await openSample(page, 'Sample two-column paper');
    await page.keyboard.press('ArrowRight');
    await expect(pageStatus(page)).toContainText('Pages 3–4');
    const equation = shownPages(page).locator('.reflow-region[data-action="beside"]');
    const [picture, action] = await Promise.all([equation.locator('.reflow-crop').boundingBox(), equation.getByRole('button').boundingBox()]);
    expect(Math.abs(picture!.y + picture!.height / 2 - action!.y - action!.height / 2)).toBeLessThan(1);
    // Wrapped lines of a bullet start where its first line does.
    const starts = await shownPages(page).locator('.reflow-listItem', { hasText: 'balance returned' }).evaluate((item) => {
      const range = document.createRange();
      range.selectNodeContents(item.lastChild!);
      return [...range.getClientRects()].map(({ left }) => left);
    });
    expect(starts).toHaveLength(2);
    expect(Math.abs(starts[0]! - starts[1]!)).toBeLessThan(0.6);

    await page.keyboard.press('ArrowRight');
    await expect(pageStatus(page)).toContainText('Pages 5–6');
    const order = [
      shownPages(page).locator('.reflow-crop'), shownPages(page).getByText('Figure 1. Water held'),
      shownPages(page).getByRole('button', { name: 'View original page 2' }),
    ];
    const boxes = await Promise.all(order.map((part) => part.boundingBox()));
    expect(boxes[1]!.y).toBeGreaterThanOrEqual(boxes[0]!.y + boxes[0]!.height);
    expect(boxes[2]!.y).toBeGreaterThanOrEqual(boxes[1]!.y + boxes[1]!.height);
  });

  test('raised, lowered and struck characters leave the lines where they are', async ({ page }) => {
    await openSample(page);
    const heights = await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reflow-paragraph')].find(({ textContent }) => textContent.includes('Tallow'))!;
      const measure = () => paragraph.getBoundingClientRect().height;
      const before = measure();
      for (const tag of ['sup', 'sub', 'del']) {
        const text = paragraph.lastChild as Text;
        const range = document.createRange();
        range.setStart(text, 4);
        range.setEnd(text, 6);
        range.surroundContents(document.createElement(tag));
      }
      return [before, measure()];
    });
    expect(heights[1]).toBe(heights[0]);
  });

  test('draws tick boxes and fractions inside their lines without changing the text', async ({ page }) => {
    await openFixture(page, 'marks.pdf');
    const book = shownPages(page).first();
    const block = (text: string) => book.locator('[data-block-id]').filter({ hasText: text });
    const lineHeight = await block('The gas is off').evaluate((element) => parseFloat(getComputedStyle(element).lineHeight));

    const line = block('cup of oil');
    expect(await line.textContent()).toBe('Add cup of oil.');
    const fraction = line.getByRole('img', { name: /^Fraction, see original page/ });
    const [add, picture, cup] = [await phraseBox(page, 'Add'), (await fraction.boundingBox())!, await phraseBox(page, 'cup')];
    expect(picture.x).toBeGreaterThan(add.right);
    expect(picture.x + picture.width).toBeLessThan(cup.left);
    // Pictures never push lines apart.
    expect((await line.boundingBox())!.height).toBeCloseTo(lineHeight, 1);

    const boxes = book.getByRole('img', { name: 'Tick box, see original page', exact: true });
    await expect(boxes).toHaveCount(3);
    for (const [index, text] of ['The gas is off', 'The doors are locked', 'The lamp is lit'].entries()) {
      const item = block(text);
      expect(await item.textContent()).toBe(text);
      const [box, words] = [(await boxes.nth(index).boundingBox())!, await phraseBox(page, text)];
      expect(box.x + box.width).toBeLessThan(words.left);
      expect(Math.abs(box.y + box.height / 2 - words.middle)).toBeLessThan(lineHeight / 4);
      expect((await item.boundingBox())!.height).toBeCloseTo(lineHeight, 1);
    }
    for (const canvas of await book.locator('.reflow-inline canvas').all()) {
      await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => {
        const { data } = element.getContext('2d')!.getImageData(0, 0, element.width, element.height);
        return data.some((value, index) => index % 4 === 0 && value < 128 && data[index + 3] === 255);
      })).toBe(true);
    }

    await selectWithMouse(page, 'Add', 'of oil.');
    expect(await copiedText(page)).toBe('Add cup of oil.');
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    await expect(marks(page)).toHaveText(['Add cup of oil.']);
    await expect(marks(page).getByRole('img')).toHaveCount(1);
    await expect(message(page)).toHaveText('');
    await boxes.first().click();
    await expect(page.getByRole('dialog', { name: 'Original page 1 of 1' })).toBeVisible();
  });

  test('says that words are crossed out, but does not copy or count that', async ({ page }) => {
    await openFixture(page, 'marks.pdf');
    const line = shownPages(page).locator('[data-block-id]').filter({ hasText: 'lock the gate' });
    await expect(line).toMatchAriaSnapshot(`
      - paragraph:
        - text: The keeper
        - deletion: /crossed out. may/
        - text: must lock the gate.
    `);
    expect(await line.textContent()).toBe('The keeper may must lock the gate.');
    await selectWithMouse(page, 'The keeper', 'lock the gate.');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('The keeper may must lock the gate.');
    expect(await copiedText(page)).toBe('The keeper may must lock the gate.');
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    await expect.poll(async () => (await marks(page).allTextContents()).join('')).toBe('The keeper may must lock the gate.');
  });

  test('says at the place itself what the text lacks', async ({ page }) => {
    await openFixture(page, 'annotations.pdf');
    await expect(shownPages(page).getByRole('note').first()).toContainText('PDF page 1');
    await openFixture(page, 'damaged.pdf');
    const notes = shownPages(page).getByRole('note');
    await expect(notes.filter({ hasText: 'PDF page 2 is damaged' })).toBeVisible();
    const last = notes.filter({ hasText: 'PDF page 4 is damaged' });
    await expect(last).toBeVisible();
    // Right below the text that breaks off, not only in a panel.
    const text = shownPages(page).locator('[data-block-id]').filter({ hasText: 'The ferryman counted the coins' });
    const [above, below] = [(await text.boundingBox())!, (await last.boundingBox())!];
    expect(below.y - (above.y + above.height)).toBeLessThan(60);
    await last.getByRole('button', { name: 'View original page 4' }).click();
    await expect(page.getByRole('dialog', { name: 'Original page 4 of 4' })).toBeVisible();
  });

  test('names all PDF pages of the visible spread', async ({ page }) => {
    await openSample(page, 'Sample two-column paper');
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(pageStatus(page)).toContainText('Pages 3–4');
    await expect(pageStatus(page)).toContainText('PDF pages 1–2');
  });

  test('stays in place while another view is shown', async ({ page }) => {
    for (const layout of ['Auto', 'Scroll']) {
      await openSample(page);
      await changeText(page, (panel) => choose(panel, layout));
      await stage(page).focus();
      await page.keyboard.press('PageDown');
      await expect(page.locator('.reflow-book[data-turning]')).toHaveCount(0);
      await page.waitForTimeout(300);
      const status = await pageStatus(page).textContent();
      const layouts = (await layoutTimings(page)).length;
      const element = await stage(page).elementHandle();

      await page.getByRole('link', { name: 'Dictionary' }).click();
      await expect(stage(page)).toBeHidden();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(300);
      await page.getByRole('link', { name: 'Reader' }).click();
      await expect(stage(page)).toBeVisible();
      await page.waitForTimeout(300);
      expect(await element!.evaluate((node) => node.isConnected)).toBe(true);
      await expect(pageStatus(page)).toHaveText(status!);
      expect((await layoutTimings(page)).length).toBe(layouts);
      if (layout === 'Scroll') {
        expect(await page.locator('.reflow-scroller').evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(100);
      }
    }
  });

  test('keeps spine, progress and an honest paper setting in forced colours', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openSample(page);
    const { spine, track, fill } = await page.evaluate(() => ({
      spine: getComputedStyle(document.querySelector('.reflow-book')!, '::before').borderInlineStartWidth,
      track: getComputedStyle(document.querySelector('.reflow-track')!).borderTopWidth,
      fill: getComputedStyle(document.querySelector('.reflow-track > span')!).backgroundColor,
    }));
    expect([spine, track]).toEqual(['1px', '1px']);
    expect(fill).not.toBe('rgba(0, 0, 0, 0)');
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(textPanel(page)).toContainText('Your device sets its own high-contrast colours');
  });
});

test.describe('on a narrow touch screen', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test('a very long file name leaves everything in place', async ({ page }) => {
    const name = `${'The Extraordinarily Long and Winding Title of a Book '.repeat(3).slice(0, 129)}.pdf`;
    expect(name).toHaveLength(133);
    await page.goto('/app#reader');
    await page.getByLabel('Open a PDF').setInputFiles({ name, mimeType: 'application/pdf', buffer: readFileSync(novel) });
    await expect(pageStatus(page)).toContainText('Page 1 of');
    const outside = await page.evaluate(() => [...document.querySelectorAll('.reflow-reader, .reflow-reader button, .reflow-stage, .reflow-page:not([inert])')]
      .filter((element) => element.getBoundingClientRect().right > 360.5 || element.getBoundingClientRect().left < -0.5).length);
    expect(outside).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });

  test('controls are large enough to touch, and the text panel shows that it goes on', async ({ page }) => {
    await openSample(page);
    await page.getByRole('button', { name: 'Text', exact: true }).tap();
    const panel = textPanel(page);
    const more = panel.getByText('More below');
    await expect(more).toBeVisible();
    const heights = await page.locator('.reflow-reader button:visible, .reflow-choice label').evaluateAll((elements) => (
      elements.map((element) => element.getBoundingClientRect().height)
    ));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    const reader = (await page.locator('.reflow-reader').boundingBox())!;
    expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(reader.height * 0.8 + 1);
    await panel.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(more).toBeHidden();
    await expect(panel.getByText('Page turn')).toBeInViewport();
  });

  test('a page shown as a picture can be enlarged', async ({ page }) => {
    // Without its model OCR fails, and the scan stays a picture.
    await page.route('**/*traineddata*', (route) => route.abort());
    await page.goto('/app#reader');
    await page.getByLabel('Open a PDF').setInputFiles(fixture('noisy-scan.pdf'));
    await expect(pageStatus(page)).toContainText('Page 1 of 1', { timeout: 30_000 });
    const picture = shownPages(page).getByRole('img', { name: 'Whole page from PDF page 1, shown as a picture' });
    const fitted = (await picture.boundingBox())!.width;
    await page.getByRole('button', { name: 'Enlarge page 1' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Original page 1 of 1' });
    await expect(dialog.getByRole('button', { name: 'Enlarge' })).toHaveAttribute('aria-pressed', 'true');
    // 1.5 times the 480 points of the PDF page, however narrow the screen is.
    await expect.poll(async () => (await dialog.getByRole('img').boundingBox())!.width).toBeCloseTo(720, 0);
    expect(fitted).toBeLessThan(360);
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await expect(dialog).toBeHidden();
    await picture.tap();
    await expect(dialog).toBeVisible();
  });

  test('large headings never split a word', async ({ page }) => {
    for (const name of ['Sample novel', 'Sample two-column paper'] as const) {
      await openSample(page, name);
      await changeText(page, async (panel) => {
        const larger = panel.getByRole('button', { name: 'Larger text' });
        while (await larger.getAttribute('aria-disabled') === null) await larger.tap();
        await choose(panel, 'Scroll');
      });
      await stage(page).focus();
      const seen = new Set<string>();
      for (let step = 0; step < 60; step += 1) {
        const words = await page.locator('.reflow-scroller .reflow-heading').evaluateAll((headings) => headings.flatMap((heading) => {
          const node = heading.firstChild as Text;
          return [...node.data.matchAll(/[^\s-]+/g)].map((match) => {
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            return { word: match[0], lines: range.getClientRects().length };
          });
        }));
        for (const { word, lines } of words) {
          seen.add(word);
          expect(lines, word).toBe(1);
        }
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(30);
      }
      expect(seen.size).toBeGreaterThan(5);
    }
  });
});

test('a low window keeps a readable area and scrolls as a whole', async ({ page }) => {
  // 1280 by 1024 at 400 % zoom.
  await page.setViewportSize({ width: 320, height: 256 });
  await openSample(page);
  const area = (await stage(page).boundingBox())!;
  expect(area.height).toBeGreaterThanOrEqual(256);
  const lines = await shownPages(page).first().locator('.reflow-page-text').evaluate((element) => (
    element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)
  ));
  expect(lines).toBeGreaterThanOrEqual(4);
  await page.getByRole('button', { name: 'Next' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('a file that is given up or replaced takes its worker with it', async ({ page }) => {
  // PDF.js searches a damaged file from end to end, and does not listen while it does.
  const buffer = Buffer.from('1 0 obj\n<<\n'.repeat(2_600_000));
  buffer.write('%PDF-1.4\n');
  const path = test.info().outputPath('endless.pdf');
  writeFileSync(path, buffer);
  for (const { view, label } of [{ view: 'reader', label: 'Open a PDF' }, { view: 'inspect', label: 'Local PDF' }]) {
    await page.goto('about:blank');
    await page.goto(`/app#${view}`);
    const choose = page.getByLabel(label);
    for (let turn = 0; turn < 3; turn += 1) {
      await choose.setInputFiles(path);
      await expect.poll(() => page.workers().length).toBeGreaterThan(0);
      await page.waitForTimeout(300);
    }
    await expect.poll(() => page.workers().length, { timeout: 5000 }).toBe(1);
    if (view === 'reader') {
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(() => page.workers().length, { timeout: 5000 }).toBe(0);
    }
  }
});

test('says that a sample needs a connection when it is not saved', async ({ page }) => {
  await page.goto('/app#reader');
  await page.route('**/fixtures/*.pdf', (route) => route.abort());
  await page.getByRole('button', { name: 'Sample novel' }).click();
  await expect(page.getByRole('alert')).toHaveText('The sample could not be loaded. Check your connection and try again.');
});

test('reports each page as it starts and always says when text came from a scan', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/app#reader');
  await page.evaluate(() => {
    const state = window as unknown as { steps: string[] };
    state.steps = [];
    new MutationObserver(() => {
      const opening = document.querySelector('.reflow-opening');
      const bar = opening?.querySelector('progress');
      const step = `${opening?.querySelector('[role=status]')?.textContent ?? ''} ${bar ? `${bar.value}/${bar.max}` : ''}`.trim();
      if (opening && state.steps.at(-1) !== step) state.steps.push(step);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.getByLabel('Open a PDF').setInputFiles(fixture('clean-scan.pdf'));
  await expect(pageStatus(page)).toContainText('Page 1 of', { timeout: 45_000 });
  const steps = await page.evaluate(() => (window as unknown as { steps: string[] }).steps);
  expect(steps).toContain('Page 1 of 1 is a scan. Reading its text… 0/1');
  await page.getByRole('button', { name: /^Check text/ }).click();
  const panel = page.getByRole('region', { name: 'About this text' });
  await expect(panel).toContainText('The text on PDF page 1 was read from a scan. It may contain mistakes.');
  await expect(panel).not.toContainText('All the text found');
  await expect(panel).not.toContainText(' ms');
});
