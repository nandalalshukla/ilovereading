import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, KeyboardEvent } from 'react';
import type { Locator, TextRange } from '../document/model';
import { coverageNotes } from './coverage-notes';
import type { CoverageNote } from './coverage-notes';
import { rangesFromDom } from './dom-selection';
import { createPosition, normalizeRanges, quoteText, resolveLocator, sourceBoxes, sourcePageAt } from './locator';
import type { OpenBook } from './open-book';
import { PageContent, PageSizeContext, SourceContext } from './page-content';
import type { BlockHighlight, PageSource } from './page-content';
import { PagedView } from './paged-view';
import type { TurnHandle } from './paged-view';
import { firstTextOffset, pageAt } from './paginate';
import { Panel, TextSettings } from './reader-controls';
import { useBookLayout, usePrefersReducedMotion, useStageSize } from './reader-hooks';
import { ScrollView } from './scroll-view';
import type { Place, ScrollHandle } from './scroll-view';
import { SelectionMenu } from './selection-menu';
import { placeHighlights, readSession, writeSession } from './session';
import type { BookSession, PlacedHighlight } from './session';
import { canShowTwoPages } from './settings';
import type { ReaderSettings } from './settings';
import { SourceView } from './source-view';
import { useSelection } from './use-selection';

type PanelName = 'text' | 'highlights' | 'about';

const families = {
  serif: '"Iowan Old Style", Charter, "Palatino Linotype", Palatino, Georgia, serif',
  sans: 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
};

const typography = ({ size, family, leading }: ReaderSettings) => ({
  '--reflow-size': `${size}px`,
  '--reflow-leading': leading,
  '--reflow-family': families[family],
}) as CSSProperties;

const sameRanges = (a: readonly TextRange[], b: readonly TextRange[]) => JSON.stringify(a) === JSON.stringify(b);

let highlightCount = 0;

export function Reader({ book, title, settings, onSettings }: {
  book: OpenBook;
  title: string;
  settings: ReaderSettings;
  onSettings: (settings: ReaderSettings) => void;
}) {
  const { document: text, pdf, pageSizes } = book;
  const { blocks, revisionId } = text;
  const stage = useRef<HTMLDivElement>(null);
  const measureHost = useRef<HTMLDivElement>(null);
  const turns = useRef<TurnHandle>(null);
  const scrolling = useRef<ScrollHandle>(null);
  const panelButtons = useRef<Partial<Record<PanelName, HTMLButtonElement | null>>>({});

  const [session, setSession] = useState<BookSession>(() => readSession(revisionId));
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [sourcePage, setSourcePage] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [scrollShare, setScrollShare] = useState<number | null>(null);
  const [jumps, setJumps] = useState(0);

  const stageSize = useStageSize(stage);
  const { layout, state: layoutState } = useBookLayout(book, measureHost, stageSize, settings);
  const prefersReducedMotion = usePrefersReducedMotion();
  const { menu, menuElement, isKeyboardMode, clear, onKey, openHighlight } = useSelection(text, stage);

  useEffect(() => writeSession(revisionId, session), [revisionId, session]);

  const placed = useMemo(() => placeHighlights(text, session.highlights), [text, session.highlights]);
  const highlightsByBlock = useMemo(() => {
    const map = new Map<string, BlockHighlight[]>();
    for (const { id, ranges } of placed) {
      for (const range of ranges ?? []) {
        map.set(range.blockId, [...map.get(range.blockId) ?? [], { id, range }]);
      }
    }
    return map;
  }, [placed]);
  const sourceHighlights = useMemo(() => placed.flatMap(({ id, ranges }) => (
    sourceBoxes(text, ranges ?? []).flatMap(({ pageIndex, boxes }) => boxes.map((box) => ({ id, pageIndex, box })))
  )), [placed, text]);
  const notes = useMemo(() => coverageNotes(text), [text]);
  const warningCount = notes.filter(({ kind }) => kind === 'warning').length;
  const source = useMemo<PageSource>(
    () => ({ pdf, pages: pageSizes, viewOriginal: setSourcePage }), [pdf, pageSizes],
  );
  const indexById = useMemo(() => new Map(blocks.map(({ id }, index) => [id, index])), [blocks]);

  const place = useMemo<Place>(() => {
    const resolution = session.position && resolveLocator(text, session.position);
    const range = resolution && resolution.status !== 'unresolved' ? resolution.ranges[0] : undefined;
    const blockIndex = range && indexById.get(range.blockId);
    return range && blockIndex !== undefined ? { blockIndex, offset: range.start } : { blockIndex: 0, offset: 0 };
  }, [session.position, text, indexById]);

  const isScroll = layout?.geometry.mode === 'scroll';
  const pagesPerSpread = layout?.geometry.pagesPerSpread ?? 1;
  const pageCount = layout?.pages.length ?? 0;
  const currentPage = layout ? pageAt(layout.pages, place.blockIndex, place.offset) : 0;
  const spread = Math.floor(currentPage / pagesPerSpread);
  const spreadCount = Math.ceil(pageCount / pagesPerSpread);
  const placeBlock = blocks[place.blockIndex];
  const pdfPage = placeBlock ? sourcePageAt(placeBlock, place.offset) : null;

  const moveTo = useCallback((next: Place) => {
    const block = blocks[next.blockIndex];
    const position = block && createPosition(text, block.id, next.offset);
    if (position) setSession((previous) => ({ ...previous, position }));
  }, [blocks, text]);

  const land = useCallback((nextSpread: number) => {
    const first = layout?.pages[nextSpread * pagesPerSpread]?.fragments
      .find(({ start, end, blockIndex }) => end > start || blocks[blockIndex]?.type === 'region');
    if (first) moveTo({ blockIndex: first.blockIndex, offset: firstTextOffset(blocks, first) });
  }, [blocks, layout, moveTo, pagesPerSpread]);

  const area = useMemo(
    () => ({ width: layout?.geometry.contentWidth ?? 0, height: layout?.geometry.contentHeight ?? 0 }), [layout],
  );
  const renderPage = (page: number) => (
    <PageContent
      blocks={blocks} fragments={layout?.pages[page]?.fragments ?? []} area={area}
      highlights={highlightsByBlock} onHighlight={openHighlight}
    />
  );

  // A new layout gets new page elements, so an open menu would point at nothing.
  useLayoutEffect(() => clear(), [layout, clear]);

  function focusStage() {
    stage.current?.focus({ preventScroll: true });
  }

  function closeSource() {
    setSourcePage(null);
    // Safari does not focus a clicked button, so the dialog has nothing to give focus back to.
    window.setTimeout(() => { if (document.activeElement === document.body) focusStage(); }, 0);
  }

  function go(direction: 1 | -1) {
    if (menu) clear();
    if (isScroll) scrolling.current?.scrollByScreen(direction);
    else turns.current?.turn(direction);
  }

  function goToEnd(end: 'first' | 'last') {
    if (isScroll) scrolling.current?.scrollToEnd(end);
    else land(end === 'first' ? 0 : spreadCount - 1);
  }

  function closePanel() {
    if (!panel) return;
    const button = panelButtons.current[panel];
    setPanel(null);
    button?.focus();
  }

  function onEscape() {
    if (menu || isKeyboardMode) {
      clear();
      focusStage();
    } else if (!turns.current?.cancel()) {
      closePanel();
    }
  }

  /** Returns true when the key moved the reader. */
  function onMoveKey(key: string, isOnStage: boolean) {
    if (key === 'ArrowRight' || key === 'PageDown') go(1);
    else if (key === 'ArrowLeft' || key === 'PageUp') go(-1);
    else if (isOnStage && key === 'Home') goToEnd('first');
    else if (isOnStage && key === 'End') goToEnd('last');
    else if (isOnStage && isScroll && key === 'ArrowDown') scrolling.current?.scrollByLine(1);
    else if (isOnStage && isScroll && key === 'ArrowUp') scrolling.current?.scrollByLine(-1);
    else return false;
    return true;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || sourcePage !== null) return;
    const target = event.target as HTMLElement;
    const isOnStage = target === stage.current;
    if (event.key === 'Escape') {
      onEscape();
      event.preventDefault();
      return;
    }
    if (isOnStage && onKey(event)) {
      event.preventDefault();
      return;
    }
    // A page must never turn under a selection, and radio buttons need the arrow keys.
    const isSelecting = menu !== null || event.shiftKey || window.getSelection()?.isCollapsed === false;
    if (isSelecting || target.closest('input, .reflow-menu')) return;
    if (onMoveKey(event.key, isOnStage)) event.preventDefault();
  }

  function addHighlight(locator: Locator) {
    if (placed.some(({ ranges }) => ranges && sameRanges(ranges, locator.ranges))) {
      setMessage('This text is already highlighted.');
    } else {
      highlightCount += 1;
      const id = `highlight-${highlightCount}`;
      setSession((previous) => ({ ...previous, highlights: [...previous.highlights, { id, locator }] }));
      setMessage('Highlighted.');
    }
    clear();
    focusStage();
  }

  function removeHighlight(id: string) {
    setSession((previous) => ({
      ...previous, highlights: previous.highlights.filter((highlight) => highlight.id !== id),
    }));
    setMessage('Highlight removed.');
  }

  async function copy(ranges: readonly TextRange[]) {
    try {
      await navigator.clipboard.writeText(quoteText(text, ranges, '\n\n'));
      setMessage('Copied.');
      clear();
      focusStage();
    } catch {
      setMessage('The browser blocked copying. Use its own copy command instead.');
    }
  }

  // Lines that continue on the next page would otherwise be copied as separate paragraphs.
  function onCopy(event: ClipboardEvent<HTMLDivElement>) {
    const selection = window.getSelection();
    if (!stage.current || !selection || selection.isCollapsed) return;
    const ranges = normalizeRanges(text, rangesFromDom(stage.current, selection.getRangeAt(0)));
    if (!ranges) return;
    event.clipboardData.setData('text/plain', quoteText(text, ranges, '\n\n'));
    event.preventDefault();
  }

  function goToHighlight({ ranges }: PlacedHighlight) {
    const first = ranges?.[0];
    const blockIndex = first && indexById.get(first.blockId);
    if (!first || blockIndex === undefined) return;
    moveTo({ blockIndex, offset: first.start });
    setJumps((count) => count + 1);
    setPanel(null);
    focusStage();
  }

  const firstShown = spread * pagesPerSpread + 1;
  const lastShown = Math.min(pageCount, (spread + 1) * pagesPerSpread);
  const pageStatus = firstShown === lastShown
    ? `Page ${firstShown} of ${pageCount}` : `Pages ${firstShown}–${lastShown} of ${pageCount}`;
  const share = isScroll
    ? scrollShare ?? place.blockIndex / Math.max(1, blocks.length - 1)
    : lastShown / Math.max(1, pageCount);
  const isAtStart = !layout || (isScroll ? share <= 0 : spread === 0);
  const isAtEnd = !layout || (isScroll ? share >= 1 : spread >= spreadCount - 1);

  const panelButton = (name: PanelName, label: string) => (
    <button
      type="button" aria-expanded={panel === name}
      ref={(element) => { panelButtons.current[name] = element; }}
      onClick={() => setPanel((open) => (open === name ? null : name))}
    >
      {label}
    </button>
  );

  return (
    <div className="reflow-reader" data-tone={settings.tone} onKeyDown={onKeyDown}>
      <header className="reflow-bar">
        <h3 title={title}>{title}</h3>
        <div className="reflow-buttons">
          {panelButton('text', 'Text')}
          {panelButton('highlights', placed.length > 0 ? `Highlights (${placed.length})` : 'Highlights')}
          {panelButton('about', warningCount > 0 ? `Notes (${warningCount})` : 'Notes')}
          <button type="button" aria-label="View original page" onClick={() => setSourcePage(pdfPage ?? 0)}>Original</button>
        </div>
      </header>

      {panel === 'text' && (
        <Panel title="Text and layout" onClose={closePanel}>
          <TextSettings
            settings={settings} onChange={onSettings} prefersReducedMotion={prefersReducedMotion}
            roomForTwo={canShowTwoPages(stageSize?.width ?? 0, settings.size)}
          />
        </Panel>
      )}
      {panel === 'highlights' && (
        <Panel title="Highlights" onClose={closePanel}>
          <HighlightList highlights={placed} onGoTo={goToHighlight} onRemove={removeHighlight} />
        </Panel>
      )}
      {panel === 'about' && (
        <Panel title="About this text" onClose={closePanel}>
          <CoverageNotes notes={notes} />
          {layout && (
            <p className="reflow-hint">
              Last layout: {pageCount} {isScroll ? 'section' : 'page'}{pageCount === 1 ? '' : 's'} in {Math.round(layout.timing.total)} ms.
            </p>
          )}
        </Panel>
      )}

      <div
        ref={stage} className="reflow-stage" tabIndex={0} role="group"
        aria-label="Book text" aria-describedby="reflow-keys"
        style={typography(layout?.settings ?? settings)}
        onCopy={onCopy} onPointerDown={() => setPanel(null)}
      >
        <PageSizeContext value={pageSizes}>
          <SourceContext value={source}>
            {layout && pageCount > 0 && (isScroll ? (
              <ScrollView
                key={`${layout.id}:${jumps}`} ref={scrolling} layout={layout} place={place} renderPage={renderPage}
                onPlace={(next, nextShare) => { moveTo(next); setScrollShare(nextShare); }}
              />
            ) : (
              <PagedView
                key={layout.id} ref={turns} layout={layout} spread={spread} renderPage={renderPage}
                animate={settings.animate && !prefersReducedMotion} onLand={land}
              />
            ))}
          </SourceContext>
        </PageSizeContext>
        {layout && pageCount === 0 && (
          <p className="reflow-empty">No text was found in this PDF. Use “Original” to see its pages.</p>
        )}
        {layoutState === 'error' && (
          <p className="reflow-empty" role="alert">The pages could not be laid out. Try another text size.</p>
        )}
      </div>

      {menu && (
        <SelectionMenu
          ref={menuElement} menu={menu} stage={stage}
          onHighlight={addHighlight}
          onCopy={(ranges) => { void copy(ranges); }}
          onRemove={(id) => { removeHighlight(id); clear(); focusStage(); }}
          rangesOf={(id) => placed.find((highlight) => highlight.id === id)?.ranges ?? []}
        />
      )}

      <footer className="reflow-footer">
        <button type="button" disabled={isAtStart} onClick={() => go(-1)}>
          <span aria-hidden="true">←</span> {isScroll ? 'Back' : 'Previous'}
        </button>
        <div className="reflow-progress">
          <p role="status">
            {!layout || layoutState === 'slow' ? 'Laying out pages…' : (
              <>
                {isScroll ? `${Math.round(share * 100)}% of the text` : pageStatus}
                {pdfPage !== null && <span className="reflow-pdf-page"><span> · </span>PDF page {pdfPage + 1}</span>}
              </>
            )}
          </p>
          <span className="reflow-track" aria-hidden="true"><span style={{ inlineSize: `${share * 100}%` }} /></span>
        </div>
        <button type="button" disabled={isAtEnd} onClick={() => go(1)}>
          {isScroll ? 'Forward' : 'Next'} <span aria-hidden="true">→</span>
        </button>
      </footer>
      <p id="reflow-keys" className="reflow-keys" data-active={isKeyboardMode || undefined}>
        {isKeyboardMode
          ? 'Arrow keys choose a word. Hold Shift to select more. Enter opens the menu, Escape stops.'
          : `Arrow keys ${isScroll ? 'move through the text' : 'turn pages'}. Enter starts selecting text.`}
      </p>
      <p role="status" className="reflow-hidden reflow-message">{message}</p>
      <div ref={measureHost} className="reflow-measure-host" style={typography(settings)} aria-hidden="true" />
      {sourcePage !== null && (
        <SourceView pdf={pdf} initialPage={sourcePage} highlights={sourceHighlights} onClose={closeSource} />
      )}
    </div>
  );
}

function HighlightList({ highlights, onGoTo, onRemove }: {
  highlights: readonly PlacedHighlight[];
  onGoTo: (highlight: PlacedHighlight) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <>
      <p className="reflow-hint">Kept only until you close or reload this tab.</p>
      {highlights.length === 0 && <p>Select text on the page, then choose Highlight.</p>}
      <ul className="reflow-highlights">
        {highlights.map((highlight) => (
          <li key={highlight.id}>
            <blockquote>{highlight.text}</blockquote>
            {!highlight.ranges && (
              <p className="reflow-hint">The text for this highlight was not found, so it is not shown on the page.</p>
            )}
            <div className="reflow-buttons">
              <button type="button" disabled={!highlight.ranges} onClick={() => onGoTo(highlight)}>Go to</button>
              <button type="button" onClick={() => onRemove(highlight.id)}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function CoverageNotes({ notes }: { notes: readonly CoverageNote[] }) {
  return (
    <>
      <p>This text was rebuilt from the PDF. The original file is unchanged.</p>
      {notes.length === 0 ? <p>Nothing was left out, and no problems were found.</p> : (
        <ul className="reflow-notes">
          {notes.map((note) => (
            <li key={note.text} data-kind={note.kind}>
              {note.kind === 'warning' && <strong>Check the original. </strong>}{note.text}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
