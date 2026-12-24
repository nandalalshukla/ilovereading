import type { ReflowDocument, SourceSpan, TextBlock } from '../document/model';

type SampleBlock = { id: string; type?: TextBlock['type']; text: string } | { id: string; region: true };

/** Hand-written documents for unit tests. The reader itself only shows extracted ones. */
export function sampleDocument(samples: readonly SampleBlock[], revisionId = 'revision-1'): ReflowDocument {
  return {
    formatVersion: 1,
    revisionId,
    blocks: samples.map((sample, index) => {
      const top = (index % 10) / 10;
      const line = (start: number, end: number): SourceSpan => ({
        pageIndex: Math.floor(index / 10), bbox: [0.1, top, 0.9, top + 0.02], start, end,
      });
      if ('region' in sample) {
        return {
          id: sample.id, type: 'region', kind: 'figure', extractedText: '', origin: 'rendered-source',
          confidence: null, sources: [line(0, 0)],
        };
      }
      const base = { id: sample.id, text: sample.text, origin: 'digital', confidence: null, sources: [line(0, sample.text.length)] } as const;
      const type = sample.type ?? 'paragraph';
      return type === 'heading' ? { ...base, sources: [...base.sources], type, level: 1 } : { ...base, sources: [...base.sources], type };
    }),
    coverage: [],
  };
}
