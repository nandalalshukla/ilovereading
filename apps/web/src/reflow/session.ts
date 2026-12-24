import type { Locator, ReflowDocument, TextRange } from '../document/model';
import { resolveLocator } from './locator';

export type Highlight = { id: string; locator: Locator };
export type BookSession = { highlights: readonly Highlight[]; position: Locator | null };

const emptySession: BookSession = { highlights: [], position: null };

// Memory only. Durable annotations need the storage work and must not look saved before it.
const sessions = new Map<string, BookSession>();

export function readSession(revisionId: string) {
  return sessions.get(revisionId) ?? emptySession;
}

export function writeSession(revisionId: string, session: BookSession) {
  sessions.set(revisionId, session);
}

export type PlacedHighlight = { id: string; text: string; ranges: TextRange[] | null };

/** Keeps highlights that cannot be placed, so the reader can see and remove them. */
export function placeHighlights(document: ReflowDocument, highlights: readonly Highlight[]): PlacedHighlight[] {
  return highlights.map(({ id, locator }) => {
    const resolution = resolveLocator(document, locator);
    return {
      id,
      text: locator.quote.exact,
      ranges: resolution.status === 'unresolved' ? null : resolution.ranges,
    };
  });
}
