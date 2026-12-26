import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { writePdf } from './reflow-pdf';

const shownPages = (page: Page) => page.locator('.reflow-page:not([inert])');
const stage = (page: Page) => page.getByRole('group', { name: 'Book text' });
const pageStatus = (page: Page) => page.locator('.reflow-progress').getByRole('status');
const notes = (page: Page) => shownPages(page).getByRole('note', { name: 'Notice from the reader, not part of the book' });

type SourcePage = { foreign?: true; unknown?: true; heading?: true; runsOn?: true; short?: true };

const vocabulary = 'the lamp burned low while rain crossed harbour and nobody on that narrow street spoke of ledger or tide until morning came again'.split(' ');

/** Pages of prose. A line of Hebrew makes the order unsure, and unknown characters may be wrong. */
function doubtfulPdf(pages: readonly SourcePage[], lines: number) {
  let word = 0;
  const contents = pages.map(({ foreign, unknown, heading, runsOn, short }, page) => Array.from({ length: short ? 10 : lines }, (_, line) => {
    const y = 720 - line * 14;
    if (heading && line === 0) return `BT /F1 20 Tf 50 ${y + 8} Td (Chapter ${page + 1}) Tj ET`;
    if (foreign && line === 5) return `BT /F2 11 Tf 50 ${y} Td (ABCD EFG HIKLM) Tj ET`;
    const isStart = (line % 5 === 0 && !(line === 0 && pages[page - 1]?.runsOn)) || (heading && line === 1);
    const isEnd = line % 5 === 4 && !(runsOn && line === lines - 1);
    let text = isStart ? `Page ${page + 1} part ${Math.floor(line / 5) + 1}` : vocabulary[(word += 7) % vocabulary.length]!;
    while (text.length < (isEnd ? 40 : 84)) text += ` ${vocabulary[(word += 7) % vocabulary.length]!}`;
    const odd = unknown && line === 7 ? ' /F2 11 Tf (XYZ) Tj' : '';
    return `BT /F1 11 Tf ${isStart ? 66 : 50} ${y} Td (${text}${isEnd ? '.' : ''}) Tj${odd} ET`;
  }).join('\n'));
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Odd def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    '3 beginbfrange <41> <57> <05D0> <58> <5A> <FFFD> <20> <20> <0020> endbfrange endcmap end end',
  ].join('\n');
  const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const pdf = writePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${contents.map((_, index) => `${6 + index * 2} 0 R`).join(' ')}] /Count ${contents.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 5 0 R >>',
    stream(cmap),
    ...contents.flatMap((content, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + index * 2} 0 R >>`,
      stream(content),
    ]),
  ]);
  return { name: 'doubtful.pdf', mimeType: 'application/pdf', buffer: pdf };
}

async function open(page: Page, pages: readonly SourcePage[], lines = 40) {
  await page.goto('about:blank');
  await page.goto('/app#reader');
  await page.getByLabel('Open a PDF').setInputFiles(doubtfulPdf(pages, lines));
  await expect(pageStatus(page)).toContainText(/Pages? 1/);
}

async function setText(page: Page, larger: number, layout?: string) {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Text and layout' });
  for (let step = 0; step < Math.abs(larger); step += 1) await panel.getByRole('button', { name: larger > 0 ? 'Larger text' : 'Smaller text' }).click();
  if (layout) await panel.getByRole('radio', { name: layout, exact: true }).check({ force: true });
  await panel.getByRole('button', { name: 'Close' }).click();
}

/** Goes through the book from the start and looks at every page. */
async function walk(page: Page) {
  await expect(page.locator('.reflow-progress')).not.toContainText('Laying out');
  await stage(page).focus();
  await page.keyboard.press('Home');
  await expect(pageStatus(page)).toContainText(/Pages? 1\D/);
  const seen: { notices: string[]; blocks: number; overflow: number }[] = [];
  for (let turn = 0; turn < 600; turn += 1) {
    seen.push(...await shownPages(page).evaluateAll((elements) => elements.map((element) => {
      const area = element.querySelector('.reflow-page-text')!;
      const bottom = Math.max(...[...area.querySelectorAll('[data-block-index], [role=note]')].map((part) => part.getBoundingClientRect().bottom));
      return {
        notices: [...area.querySelectorAll('[role=note]')].map((note) => note.querySelector('p')!.textContent),
        blocks: area.querySelectorAll('[data-block-id], canvas').length,
        overflow: bottom - element.querySelector('.reflow-folio')!.getBoundingClientRect().top,
      };
    })));
    if (await page.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')) return seen;
    const status = await pageStatus(page).textContent();
    await page.keyboard.press('ArrowRight');
    await expect(pageStatus(page)).not.toHaveText(status!);
  }
  throw new Error('The book does not end.');
}

const orderOn = (pages: string) => `On PDF ${pages}, the order of the text may be wrong.`;
const plain: SourcePage = {};

test.describe('notices about text that may be wrong', () => {
  test.use({ viewport: { width: 1280, height: 800 }, contextOptions: { reducedMotion: 'reduce' } });

  test('stand before the text of the page, once, and open the original', async ({ page }) => {
    await open(page, [plain, { foreign: true, unknown: true }, plain, plain, { foreign: true, heading: true }, { foreign: true }, { foreign: true }, plain]);
    const seen = await walk(page);
    expect(seen.flatMap(({ notices }) => notices)).toEqual([
      `${orderOn('page 2')} Some characters may also be wrong.`, orderOn('pages 5–7'),
    ]);

    await page.keyboard.press('Home');
    while (await notes(page).count() === 0) await page.getByRole('button', { name: 'Next' }).click();
    const note = (await notes(page).boundingBox())!;
    const text = (await shownPages(page).locator('[data-block-id]').filter({ hasText: 'Page 2 part 1' }).boundingBox())!;
    expect(text.y).toBeGreaterThanOrEqual(note.y + note.height - 1);
    expect(text.y - note.y - note.height).toBeLessThan(30);
    await notes(page).getByRole('button', { name: 'View original page 2' }).click();
    await expect(page.getByRole('dialog', { name: 'Original page 2 of 8' })).toBeVisible();
  });

  test('are said once at the start when they go for the whole book', async ({ page }) => {
    await open(page, Array<SourcePage>(12).fill({ foreign: true }));
    const seen = await walk(page);
    expect(seen.flatMap(({ notices }) => notices)).toEqual(['Throughout this book, the order of the text may be wrong.']);
    expect(seen[0]!.notices).toHaveLength(1);
  });

  test('are never selected, copied, highlighted or used as the position', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    await open(page, [{ runsOn: true }, { foreign: true }]);
    while (await notes(page).count() === 0) await page.getByRole('button', { name: 'Next' }).click();
    const sides = await notes(page).evaluate((note) => {
      const blocks = [...note.closest('.reflow-page')!.querySelectorAll('[data-block-id]')];
      const after = blocks.findIndex((block) => note.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING);
      return [blocks[after - 1]!, blocks[after]!].map((block) => {
        const { x, y, height } = block.getBoundingClientRect();
        return { x, y, height, words: block.textContent.slice(0, 13) };
      });
    });
    const [above, below] = [sides[0]!, sides[1]!];
    // Page 2 starts inside a paragraph, so the notice comes before that one.
    expect(below.words).toBe('Page 1 part 8');
    await page.mouse.move(above.x + 4, above.y + above.height - 8);
    await page.mouse.down();
    await page.mouse.move(below.x + 200, below.y + 10, { steps: 8 });
    await page.mouse.up();
    const copied = await page.evaluate(() => {
      let text = '';
      const event = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData: (_type: string, value: string) => { text = value; } } });
      document.querySelector('.reflow-stage [data-block-id]')!.dispatchEvent(event);
      return text || (getSelection()?.toString() ?? '');
    });
    expect(copied).toMatch(/\n\nPage 1 part 8/);
    expect(copied).not.toContain('order of the text');
    await page.getByRole('button', { name: 'Highlight', exact: true }).click();
    await expect(shownPages(page).locator('mark')).toHaveCount(2);
    await expect(notes(page).locator('mark')).toHaveCount(0);

    // Choosing words with the keyboard starts in the book.
    await stage(page).focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('Page');
  });

  test('stay with their text at every size, and never fill a page alone', async ({ page }) => {
    test.setTimeout(180_000);
    const pages: SourcePage[] = [plain, { foreign: true }, plain, plain, { unknown: true, heading: true, foreign: true }, plain, plain, { foreign: true }];
    for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 360, height: 740 }, { width: 320, height: 256 }, { width: 740, height: 360 }]) {
      await page.setViewportSize(viewport);
      await open(page, pages, viewport.height < 400 ? 10 : 40);
      for (const larger of [0, 3, 2]) {
        if (larger) await setText(page, larger);
        await page.waitForTimeout(400);
        const seen = await walk(page);
        const label = `${viewport.width}, ${larger}`;
        expect(seen.flatMap(({ notices }) => notices), label).toEqual([
          orderOn('page 2'), `${orderOn('page 5')} Some characters may also be wrong.`, orderOn('page 8'),
        ]);
        for (const { blocks, overflow } of seen) {
          expect(blocks, label).toBeGreaterThan(0);
          expect(overflow, label).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test('about missing content never fill a page alone either', async ({ page }) => {
    test.setTimeout(120_000);
    for (const name of ['damaged.pdf', 'annotations.pdf']) {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 740 }, { width: 330, height: 420 }]) {
        await page.setViewportSize(viewport);
        await page.goto('about:blank');
        await page.goto('/app#reader');
        await page.getByLabel('Open a PDF').setInputFiles(fileURLToPath(new URL(`../apps/web/public/fixtures/${name}`, import.meta.url)));
        await expect(pageStatus(page)).toContainText(/Pages? 1/);
        for (const larger of [0, 1, 1, 1, 2]) {
          if (larger) await setText(page, larger);
          await page.waitForTimeout(300);
          const seen = await walk(page);
          expect(seen.flatMap(({ notices }) => notices).length).toBeGreaterThan(0);
          for (const { blocks } of seen) expect(blocks, `${name}, ${viewport.width}, ${larger}`).toBeGreaterThan(0);
        }
      }
    }
  });

  test('scroll with the text and are not skipped on the way back to a place', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await open(page, [plain, { short: true }, { foreign: true, heading: true }, plain, plain]);
    while (await notes(page).count() === 0) await page.getByRole('button', { name: 'Next' }).click();
    const status = await pageStatus(page).textContent();
    const inPages = await notes(page).evaluate((note) => note.closest('.reflow-page')!.querySelector('[role=note], [data-block-id]') === note);
    expect(inPages).toBe(true);
    await setText(page, 0, 'Scroll');
    const note = page.locator('.reflow-scroller').getByRole('note');
    await expect(note).toHaveText(new RegExp(orderOn('page 3')));
    await expect(note).toBeInViewport({ ratio: 1 });
    await setText(page, 0, 'Auto');
    await expect(pageStatus(page)).toHaveText(status!);
  });

  test('are called notes, outside of the lists and paragraphs of the book', async ({ page }) => {
    await open(page, [{ foreign: true }]);
    await expect(shownPages(page).first().locator('.reflow-page-text')).toMatchAriaSnapshot(`
      - note "Notice from the reader, not part of the book":
        - paragraph: On PDF page 1, the order of the text may be wrong.
        - button "View original page 1"
      - paragraph: /Page 1 part 1/
    `);
  });
});
