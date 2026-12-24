import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { isTextBlock } from '../document/model';
import type { InlineStyle, ReflowDocument } from '../document/model';
import { PageContent, PageSizeContext } from './page-content';
import { sampleDocument } from './test-support';

// Drawing needs a browser. Only the text is rendered here.
vi.mock('./source-render', () => ({ renderCrop: () => Promise.resolve() }));

function render({ blocks }: ReflowDocument, highlight?: { blockId: string; start: number; end: number }, height = 4000) {
  const fragments = blocks.map((block, blockIndex) => ({
    blockIndex, start: 0, end: isTextBlock(block) ? block.text.length : 0, isStart: true, isEnd: true, above: 0, below: 0,
  }));
  const pages = new Map([[0, { width: 600, height, rotation: 0 }]]);
  return renderToStaticMarkup(createElement(PageSizeContext, { value: pages }, createElement(PageContent, {
    blocks, fragments, area: { width: 300, height: 500 },
    highlights: new Map(highlight ? [[highlight.blockId, [{ id: 'h', range: highlight }]]] : []),
  })));
}

const inside = (html: string, tag: string) => new RegExp(`<${tag}[^>]*>(.*)</${tag}>`).exec(html)?.[1];
const plain = (html = '') => html.replace(/<[^>]*>/g, '');

function styled(text: string, styles: InlineStyle[]) {
  const document = sampleDocument([{ id: 'a', text }]);
  const [block] = document.blocks;
  if (block && isTextBlock(block)) block.styles = styles;
  return document;
}

it('shows raised, lowered and struck text without changing its characters', () => {
  const text = 'You may must leave 106 of H2O 😀2.';
  const at = (part: string) => text.indexOf(part);
  const document = styled(text, [
    { start: at('must'), end: at('must') + 4, kind: 'strike' },
    { start: at('6'), end: at('6') + 1, kind: 'superscript' },
    { start: at('2O'), end: at('2O') + 1, kind: 'subscript' },
    { start: at('😀') + 2, end: at('😀') + 3, kind: 'superscript' },
  ]);
  const html = render(document);
  expect(html).toContain('<s>must</s>');
  expect(html).toContain('<sup>6</sup>');
  expect(html).toContain('H<sub>2</sub>O');
  expect(html).toContain('😀<sup>2</sup>');
  expect(plain(inside(html, 'p'))).toBe(text);
});

it('keeps one highlight around styled text', () => {
  const html = render(styled('10 6 apples', [{ start: 3, end: 4, kind: 'superscript' }]), { blockId: 'a', start: 0, end: 11 });
  expect(inside(html, 'mark')).toBe('10 <sup>6</sup> apples');
  expect(html.match(/<mark/g)).toHaveLength(1);
});

it('gives the bullet its own box and leaves the text whole', () => {
  const html = render(sampleDocument([{ id: 'a', type: 'listItem', text: '• The rack was dry.' }, { id: 'b', type: 'listItem', text: 'Drawn bullet' }]));
  expect(html).toContain('<span class="reflow-marker">• </span>The rack was dry.');
  expect(html).toContain('reflow-unmarked');
});

it('orders a picture, its caption and the link', () => {
  const html = render(sampleDocument([{ id: 'a', region: true }, { id: 'b', type: 'caption', text: 'Figure 1' }]));
  const order = ['reflow-crop', 'Figure 1', 'View original page'].map((part) => html.lastIndexOf(part));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(html.match(/<button/g)).toHaveLength(1);
});

it('puts the action beside a picture as low as a line, which also stands for the bullet', () => {
  const html = render(sampleDocument([{ id: 'a', region: true }, { id: 'b', type: 'listItem', text: 'Doors are locked' }]), undefined, 800);
  expect(html).toContain('data-action="beside"');
  expect(html).toContain('aria-label="View original page 1"');
  expect(html).not.toContain('reflow-region-action');
  expect(html).not.toContain('reflow-unmarked');
});
