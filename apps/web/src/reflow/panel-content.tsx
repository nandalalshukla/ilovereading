import { useLayoutEffect, useRef } from 'react';
import { ActionButton } from '../action-button';
import type { CoverageNote } from './coverage-notes';
import type { PlacedHighlight } from './session';

export function HighlightList({ highlights, onGoTo, onRemove }: {
  highlights: readonly PlacedHighlight[];
  onGoTo: (highlight: PlacedHighlight) => void;
  onRemove: (id: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const removedAt = useRef<number | null>(null);

  // The pressed button leaves with its highlight, so the focus moves to the next one.
  useLayoutEffect(() => {
    if (removedAt.current === null) return;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>('.reflow-remove') ?? [];
    const next = buttons[Math.min(removedAt.current, buttons.length - 1)];
    removedAt.current = null;
    (next ?? list.current?.closest('.reflow-panel')?.querySelector('button'))?.focus();
  }, [highlights]);

  return (
    <>
      <p className="reflow-hint">Kept only until you close or reload this tab.</p>
      {highlights.length === 0 && <p>Select text on the page, then choose Highlight.</p>}
      <ul ref={list} className="reflow-highlights">
        {highlights.map((highlight, index) => (
          <li key={highlight.id}>
            <blockquote>{highlight.text}</blockquote>
            {!highlight.ranges && (
              <p className="reflow-hint">The text for this highlight was not found, so it is not shown on the page.</p>
            )}
            <div className="reflow-buttons">
              <ActionButton disabled={!highlight.ranges} onClick={() => onGoTo(highlight)}>Go to</ActionButton>
              <button
                type="button" className="reflow-remove"
                onClick={() => { removedAt.current = index; onRemove(highlight.id); }}
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const noteGroups = [
  { kind: 'warning', title: 'Check against the original' },
  { kind: 'left-out', title: 'Left out of the text' },
  { kind: 'picture', title: 'Shown as pictures' },
] as const;

export function CoverageNotes({ notes, summary }: { notes: readonly CoverageNote[]; summary: string }) {
  return (
    <>
      <p>This text was rebuilt from the PDF. The original file is unchanged.</p>
      {notes.length === 0 && <p>{summary}</p>}
      {noteGroups.map(({ kind, title }) => {
        const group = notes.filter((note) => note.kind === kind);
        return group.length > 0 && (
          <section key={kind} className="reflow-notes" data-kind={kind}>
            <h5>{title}</h5>
            <ul>
              {group.map((note) => (
                <li key={note.text}>
                  {note.text}
                  {note.removed && <ul>{note.removed.map((line) => <li key={line}>{line}</li>)}</ul>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
