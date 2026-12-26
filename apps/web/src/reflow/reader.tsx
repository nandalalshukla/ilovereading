import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, KeyboardEvent } from 'react';
import type { Locator, TextRange } from '../document/model';
import { ActionButton } from '../action-button';
import { coverageNotes, formatPages, plainSummary } from './coverage-notes';
import { rangesFromDom } from './dom-selection';
import { createPosition, normalizeRanges, quoteText, resolveLocator, sourceBoxes, sourcePageAt, sourcePagesOf } from './locator';
import type { OpenBook } from './open-book';
import { FactsContext, SourceContext } from './book-context';
import type { PageSource } from './book-context';
import type { BlockHighlight } from './inline-text';
import { PageContent } from './page-content';
import { PagedView } from './paged-view';
import type { TurnHandle } from './paged-view';
import { firstTextOffset, pageAt } from './paginate';
import { CoverageNotes, HighlightList } from './panel-content';
import { Panel, TextSettings } from './reader-controls';
import { useBookLayout, useForcedColors, useMessage, usePrefersReducedMotion, useStageSize } from './reader-hooks';
import { ScrollView } from './scroll-view';
import type { Place, ScrollHandle } from './scroll-view';
import { SelectionMenu } from './selection-menu';
import { placeHighlights, readSession, writeSession } from './session';
import type { BookSession, PlacedHighlight } from './session';
import { canShowTwoPages, typography } from './settings';
import type { ReaderSettings } from './settings';
import { SourceView } from './source-view';
import { useSelection } from './use-selection';

type PanelName = 'text' | 'highlights' | 'about';

const sameRanges = (a: readonly TextRange[], b: readonly TextRange[]) => JSON.stringify(a) === JSON.stringify(b);

let highlightCount = 0;

export function Reader({ book, title, settings, onSettings }: {
  book: OpenBook;
  title: string;
  settings: ReaderSettings;
  onSettings: (settings: ReaderSettings) => void;
}) {
  const { document: text, pdf, facts } = book;
  const { blocks, revisionId } = text;
  const stage = useRef<HTMLDivElement>(null);
  const measureHost = useRef<HTMLDivElement>(null);
  const turns = useRef<TurnHandle>(null);
  const scrolling = useRef<ScrollHandle>(null);
  const panelButtons = useRef<Partial<Record<PanelName, HTMLButtonElement | null>>>({});

  const [session, setSession] = useState<BookSession>(() => readSession(revisionId));
  const [panel, setPanel] = useState<PanelName | null>(null);
  const [original, setOriginal] = useState<{ pageIndex: number; isLarge: boolean } | null>(null);
  const [message, setMessage] = useMessage();
  const [scrollShare, setScrollShare] = useState<number | null>(null);
  const [jumps, setJumps] = useState(0);

  const { size: stageSize, isShown } = useStageSize(stage);
  const { layout, state: layoutState } = useBookLayout(book, measureHost, stageSize, isShown, settings);
  const prefersReducedMotion = usePrefersReducedMotion();
  const hasForcedColors = useForcedColors();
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
    () => ({ pdf, viewOriginal: (pageIndex, isLarge) => setOriginal({ pageIndex, isLarge }) }), [pdf],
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

  // The browser drops the focus to the page when its element goes away, for example a link on
  // a page that was laid out again. Then the arrow keys would stop turning pages.
  const lastFocused = useRef<Element | null>(null);
  useEffect(() => {
    if (document.activeElement !== document.body || !lastFocused.current || lastFocused.current.isConnected) return;
    lastFocused.current = null;
    focusStage();
  });

  // An open dialog would block the rest of the app after the reader is hidden.
  useEffect(() => { if (!isShown) setOriginal(null); }, [isShown]);

  function closeSource() {
    setOriginal(null);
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
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || original) return;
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
      setMessage({ text: 'This text is already highlighted.', kind: 'brief' });
    } else {
      highlightCount += 1;
      const id = `highlight-${highlightCount}`;
      setSession((previous) => ({ ...previous, highlights: [...previous.highlights, { id, locator }] }));
      setMessage({ text: 'Highlighted.', kind: 'quiet' });
    }
    clear();
    focusStage();
  }

  function removeHighlight(id: string) {
    setSession((previous) => ({
      ...previous, highlights: previous.highlights.filter((highlight) => highlight.id !== id),
    }));
    setMessage({ text: 'Highlight removed.', kind: 'quiet' });
  }

  async function copy(ranges: readonly TextRange[]) {
    try {
      await navigator.clipboard.writeText(quoteText(text, ranges, '\n\n'));
      setMessage({ text: 'Copied.', kind: 'brief' });
      clear();
      focusStage();
    } catch {
      setMessage({ text: 'The browser blocked copying. Use its own copy command instead.', kind: 'problem' });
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
  const shownPages = isScroll
    ? null : sourcePagesOf(blocks, layout?.pages.slice(firstShown - 1, lastShown).flatMap(({ fragments }) => fragments) ?? []);
  const pdfPages = shownPages ?? (pdfPage === null ? [] : [pdfPage]);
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
    <div
      className="reflow-reader" data-tone={settings.tone}
      onKeyDown={onKeyDown} onFocus={(event) => { lastFocused.current = event.target; }}
    >
      <header className="reflow-bar">
        <h3 title={title}>{title}</h3>
        <div className="reflow-buttons">
          {panelButton('text', 'Text')}
          {panelButton('highlights', placed.length > 0 ? `Highlights (${placed.length})` : 'Highlights')}
          {panelButton('about', warningCount > 0 ? `Check text (${warningCount})` : 'About')}
          <button type="button" aria-label="View original page" onClick={() => setOriginal({ pageIndex: pdfPage ?? 0, isLarge: false })}>Original</button>
        </div>
      </header>

      {panel === 'text' && (
        <Panel title="Text and layout" onClose={closePanel}>
          <TextSettings
            settings={settings} onChange={onSettings} prefersReducedMotion={prefersReducedMotion}
            hasForcedColors={hasForcedColors} roomForTwo={canShowTwoPages(stageSize?.width ?? 0, settings.size)}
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
          <CoverageNotes notes={notes} summary={plainSummary(text)} />
        </Panel>
      )}

      <div
        ref={stage} className="reflow-stage" data-view-focus tabIndex={0} role="group"
        aria-label="Book text" aria-describedby="reflow-keys"
        style={layout ? typography(layout.settings, layout.geometry) as CSSProperties : undefined}
        onCopy={onCopy} onPointerDown={() => setPanel(null)}
      >
        <FactsContext value={facts}>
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
        </FactsContext>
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
        <ActionButton disabled={isAtStart} onClick={() => go(-1)}>
          <span aria-hidden="true">←</span> {isScroll ? 'Back' : 'Previous'}
        </ActionButton>
        <div className="reflow-progress">
          <p role="status">
            {!layout || layoutState === 'slow' ? 'Laying out pages…' : (
              <>
                {isScroll ? `${Math.round(share * 100)}% of the text` : pageStatus}
                {pdfPages.length > 0 && <span className="reflow-pdf-page"><span> · </span>PDF {formatPages(pdfPages)}</span>}
              </>
            )}
          </p>
          <span className="reflow-track" aria-hidden="true"><span style={{ inlineSize: `${share * 100}%` }} /></span>
        </div>
        <ActionButton disabled={isAtEnd} onClick={() => go(1)}>
          {isScroll ? 'Forward' : 'Next'} <span aria-hidden="true">→</span>
        </ActionButton>
      </footer>
      <p id="reflow-keys" className="reflow-keys" data-active={isKeyboardMode || undefined}>
        {isKeyboardMode
          ? 'Arrow keys choose a word. Hold Shift to select more. Enter opens the menu, Escape stops.'
          : `Arrow keys ${isScroll ? 'move through the text' : 'turn pages'}. Enter starts selecting text.`}
      </p>
      <div className="reflow-toast" data-kind={message?.kind ?? 'quiet'}>
        <p role="status" className="reflow-message">{message?.text}</p>
        {message?.kind === 'problem' && (
          <button type="button" className="reflow-link" onClick={() => { setMessage(null); focusStage(); }}>Dismiss</button>
        )}
      </div>
      <div ref={measureHost} className="reflow-measure-host" aria-hidden="true" />
      {original && (
        <SourceView
          pdf={pdf} initialPage={original.pageIndex} startsLarge={original.isLarge}
          highlights={sourceHighlights} onClose={closeSource}
        />
      )}
    </div>
  );
}
