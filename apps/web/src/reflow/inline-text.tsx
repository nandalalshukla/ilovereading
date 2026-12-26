import { Fragment as Group, useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { InlineRegion, TextBlock, TextRange } from '../document/model';
import { FactsContext, SourceContext } from './book-context';
import type { BookFacts } from './book-facts';
import { markerLength, splitByHighlights, splitByStyles } from './paginate';
import type { Fragment } from './paginate';
import { inlineSize } from './source-geometry';
import { renderCrop } from './source-render';

export type BlockHighlight = { id: string; range: TextRange };

const pictureNames: Record<InlineRegion['kind'], string> = { mark: 'Tick box', fraction: 'Fraction', icon: 'Small picture' };

/**
 * A picture from inside a line of the source. It holds no text, because selections and
 * highlights count the characters of the block, so everything about it is in its label.
 */
function InlinePicture({ block, region }: { block: TextBlock; region: InlineRegion }) {
  const source = useContext(SourceContext);
  const { pageSizes } = useContext(FactsContext);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const { height, ratio } = inlineSize(region, block, pageSizes);
  const { at, bbox, kind, pageIndex } = region;
  const inside = region.extractedText?.trim();

  useEffect(() => {
    const element = canvas.current;
    if (!element || !source) return;
    const controller = new AbortController();
    renderCrop(source.pdf, pageIndex, bbox, element, element.offsetWidth, controller.signal)
      .catch(() => { if (!controller.signal.aborted) setHasFailed(true); });
    return () => controller.abort();
  }, [source, pageIndex, bbox]);

  // The text has no spaces where only the picture stood between two words.
  const touches = /[\p{L}\p{N}]/u;
  const gaps = [
    ...(touches.test(block.text.charAt(at - 1)) ? ['reflow-gap-before'] : []),
    ...(touches.test(block.text.charAt(at)) ? ['reflow-gap-after'] : []),
  ];

  return (
    <span
      className={['reflow-inline', ...gaps].join(' ')} role="img" data-kind={kind} data-failed={hasFailed || undefined}
      aria-label={`${pictureNames[kind]}, see original page${inside ? `. Text in it: ${inside}` : ''}`}
      style={{ '--tall': `${height}em`, '--ratio': ratio } as CSSProperties}
      onClick={() => { if (window.getSelection()?.isCollapsed !== false) source?.viewOriginal(pageIndex, false); }}
    >
      {source && <canvas ref={canvas} />}
    </span>
  );
}

/** Pictures that stand where a list has its bullet. */
export function leadingPictures(block: TextBlock) {
  if (block.type !== 'listItem' && block.type !== 'paragraph') return [];
  return (block.inlineRegions ?? []).filter(({ at, kind }) => at === 0 && (kind === 'mark' || (kind === 'icon' && block.type === 'listItem')));
}

const typedMarkerWidth = (marker: string) => (
  // Short numbers share a width, so items 9 and 10 line up.
  /^[^\p{L}\p{N}([]/u.test(marker) ? 1.1 : Math.max(2, marker.trimEnd().length * 0.55 + 0.4)
);

/** Room for the bullet, number or tick box at the start of a block, in em. */
export function markerWidth(block: TextBlock, pageSizes: BookFacts['pageSizes']) {
  const typed = block.type === 'listItem' ? block.text.slice(0, markerLength(block.text)) : '';
  const pictures = leadingPictures(block).reduce((sum, region) => {
    const { height, ratio } = inlineSize(region, block, pageSizes);
    return sum + height * ratio + 0.5;
  }, 0);
  return pictures + (typed ? typedMarkerWidth(typed) : 0);
}

const styleElements = { superscript: 'sup', subscript: 'sub', strike: 'del' } as const;

/** Styles nest around text that is itself unchanged, because selections and highlights count its characters. */
function StyledText({ block, start, end }: { block: TextBlock; start: number; end: number }) {
  if (!block.styles?.some((style) => style.start < end && style.end > start)) return block.text.slice(start, end);
  return splitByStyles(block.text, start, end, block.styles).map((part) => (
    <Group key={part.start}>
      {part.kinds.reduce<ReactNode>((content, kind) => {
        const Element = styleElements[kind];
        return <Element>{content}</Element>;
      }, part.text)}
    </Group>
  ));
}

/** Longest start of a word that is kept on the line of the picture before it. */
const maxJoined = 12;

/** Text with the pictures that stand in it. A picture belongs to the character after it, so a page cut there moves both. */
function TextWithPictures({ block, start, end }: { block: TextBlock; start: number; end: number }) {
  const leading = leadingPictures(block);
  const pictures = (block.inlineRegions ?? []).filter((region) => (
    !leading.includes(region) && region.at >= start && (region.at < end || (region.at === end && end === block.text.length))
  ));
  if (pictures.length === 0) return <StyledText block={block} start={start} end={end} />;
  const offsets = [...new Set(pictures.map(({ at }) => at))].sort((a, b) => a - b);
  return (
    <>
      <StyledText block={block} start={start} end={offsets[0]!} />
      {offsets.map((at, index) => {
        const limit = offsets[index + 1] ?? end;
        const word = /^\S*/.exec(block.text.slice(at, Math.min(limit, at + maxJoined)))![0];
        return (
          <Group key={at}>
            <span className="reflow-joined">
              {pictures.filter((region) => region.at === at).map((region, order) => <InlinePicture key={order} block={block} region={region} />)}
              <StyledText block={block} start={at} end={at + word.length} />
            </span>
            <StyledText block={block} start={at + word.length} end={limit} />
          </Group>
        );
      })}
    </>
  );
}

export function TextFragment({ block, fragment: { start, end }, highlights, onHighlight }: {
  block: TextBlock;
  fragment: Fragment;
  highlights: readonly BlockHighlight[];
  onHighlight: ((id: string, element: HTMLElement) => void) | undefined;
}) {
  const range = (from: number, to: number) => {
    if (highlights.length === 0) return <TextWithPictures block={block} start={from} end={to} />;
    return splitByHighlights(block.text, from, to, highlights).map((part) => {
      const id = part.highlightIds.at(-1);
      const text = <TextWithPictures key={part.start} block={block} start={part.start} end={part.start + part.text.length} />;
      return id === undefined ? text : (
        <mark
          key={part.start} data-highlight-id={id}
          onClick={(event) => {
            if (window.getSelection()?.isCollapsed !== false) onHighlight?.(id, event.currentTarget);
          }}
        >
          {text}
        </mark>
      );
    });
  };
  const typed = block.type === 'listItem' && start === 0 ? Math.min(markerLength(block.text), end) : 0;
  const leading = start === 0 ? leadingPictures(block) : [];
  if (typed === 0 && leading.length === 0) return range(start, end);
  return (
    <>
      <span className="reflow-marker">
        {leading.map((region, order) => <InlinePicture key={order} block={block} region={region} />)}
        {typed > 0 && range(0, typed)}
      </span>
      {range(typed, end)}
    </>
  );
}
