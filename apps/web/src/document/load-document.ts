import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { abortable } from './abortable.ts';
import { extractSourcePage } from './extract-page.ts';
import type { ReflowDocument, SourcePage } from './model.ts';
import { DamageCheck } from './page-damage.ts';
import { reconstruct } from './reconstruct.ts';

function unreadablePage(pageIndex: number): SourcePage {
  return {
    pageIndex, width: 612, height: 792, runs: [], graphics: [],
    warnings: ['text-unreadable', 'graphics-unreadable', 'page-damaged'],
  };
}

/** Improves one extracted page, for example with OCR, before the whole document is reconstructed. */
export type RefinePage = (page: PDFPageProxy, sourcePage: SourcePage, signal: AbortSignal) => Promise<SourcePage>;

export async function loadReflowDocument(
  pdf: PDFDocumentProxy,
  signal: AbortSignal,
  onPage?: (done: number, total: number) => void,
  refine?: RefinePage,
): Promise<ReflowDocument> {
  const pages: SourcePage[] = [];
  const damage = new DamageCheck(pdf);
  for (let index = 0; index < pdf.numPages; index += 1) {
    signal.throwIfAborted();
    try {
      const page = await abortable(pdf.getPage(index + 1), signal);
      const extracted = await extractSourcePage(page, signal);
      for (const warning of await abortable(damage.warningsFor(extracted), signal)) {
        if (!extracted.warnings.includes(warning)) extracted.warnings.push(warning);
      }
      pages.push(refine ? await refine(page, extracted, signal) : extracted);
      page.cleanup();
    } catch {
      signal.throwIfAborted();
      // One damaged page must not cost the reader the rest of the book.
      pages.push(unreadablePage(index));
    }
    onPage?.(index + 1, pdf.numPages);
  }
  return reconstruct(pages);
}
