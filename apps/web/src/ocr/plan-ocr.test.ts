import { describe, expect, it } from 'vitest';
import type { NormBox, SourcePage } from '../document/model';
import { planOcr } from './plan-ocr';

const image = (...bbox: NormBox) => ({ kind: 'image' as const, bbox });
const text = (value: string, bbox: NormBox = [0.1, 0.05, 0.9, 0.08]) =>
  ({ text: value, bbox, origin: 'digital' as const, fontSize: 0.02 });
const page = (parts: Partial<SourcePage>): SourcePage =>
  ({ pageIndex: 0, width: 396, height: 612, runs: [], graphics: [], warnings: [], ...parts });
const prose = 'The river is calm and the bridge is clear. '.repeat(20);

describe('planOcr', () => {
  it.each([
    ['a scan', page({ graphics: [image(0, 0, 1, 1)] }), 'no-usable-text'],
    ['a scan with stray marks', page({ runs: [text(' --- ')], graphics: [image(0, 0, 1, 1)] }), 'no-usable-text'],
    ['an unreadable text layer', page({ warnings: ['text-unreadable'] }), 'no-usable-text'],
    ['a broken font', page({ runs: [text('\uE001\uE002\uE003 a')] }), 'garbled-text'],
    ['suspected garbling', page({ runs: [text(prose)], warnings: ['possible-garbled-text'] }), 'garbled-text'],
    ['a scan with a stamped notice', page({
      runs: [text('Downloaded from the town library on 3 May', [0.1, 0.97, 0.9, 0.99])], graphics: [image(0, 0, 1, 1)],
    }), 'unread-image'],
  ])('reads the whole page for %s', (_, source, reason) => {
    expect(planOcr(source)).toEqual({ recognize: true, reason, area: [0, 0, 1, 1] });
  });

  it.each([
    ['digital text', page({ runs: [text(prose)] }), 'digital-text'],
    ['a digital page with a logo', page({ runs: [text(prose)], graphics: [image(0.4, 0, 0.6, 0.1)] }), 'digital-text'],
    ['a scan that already has its text layer', page({
      runs: [text(prose, [0.1, 0.1, 0.9, 0.9])], graphics: [image(0, 0, 1, 1)],
    }), 'digital-text'],
    ['a blank page', page({}), 'nothing-to-read'],
    ['a page with only rules', page({ graphics: [{ kind: 'vector', bbox: [0, 0, 1, 0.01] }] }), 'nothing-to-read'],
  ])('skips %s', (_, source, reason) => {
    expect(planOcr(source)).toEqual({ recognize: false, reason });
  });

  it('limits a mixed page to its unread images', () => {
    const source = page({
      runs: [text(prose)],
      graphics: [image(0.1, 0.4, 0.5, 0.7), image(0.5, 0.6, 0.9, 0.9), image(0, 0, 0.1, 0.1)],
    });
    expect(planOcr(source)).toEqual({ recognize: true, reason: 'unread-image', area: [0.1, 0.4, 0.9, 0.9] });
  });

  it('reads the whole page when forced', () => {
    expect(planOcr(page({ runs: [text(prose)] }), true)).toEqual({ recognize: true, reason: 'forced', area: [0, 0, 1, 1] });
  });
});
