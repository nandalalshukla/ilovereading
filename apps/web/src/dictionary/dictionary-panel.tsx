import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { credits, lookup } from './dictionary';
import type { DictionaryEntry, LookupResult, PackCredits } from './lookup';
import './dictionary-panel.css';

type Group = DictionaryEntry['groups'][number];

const collapsedSenses = 4;

function countOf(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function SenseGroup({ group: { partOfSpeech, senses }, headword }: { group: Group; headword: string }) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const canExpand = senses.length > collapsedSenses + 1;
  const shown = canExpand && !expanded ? senses.slice(0, collapsedSenses) : senses;

  return (
    <div className="dictionary-group">
      <h4>{partOfSpeech}</h4>
      <div>
        <ol id={listId}>
          {shown.map(({ definition, examples, synonyms }, index) => (
            <li key={index}>
              <p className="dictionary-definition">{definition}</p>
              {examples.map(({ text, source }, exampleIndex) => (
                <p key={exampleIndex} className="dictionary-example">
                  <q>{text}</q>{source && <cite> ({source})</cite>}
                </p>
              ))}
              {synonyms.length > 0 && (
                <p className="dictionary-synonyms"><span>Synonyms:</span> {synonyms.join(', ')}</p>
              )}
            </li>
          ))}
        </ol>
        {canExpand && (
          <button
            type="button"
            className="dictionary-more"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show fewer' : `Show all ${senses.length}`}
            <span className="dictionary-hidden"> {partOfSpeech} senses of {headword}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function BaseNote({ word, entry: { headword, baseOf } }: { word: string; entry: DictionaryEntry }) {
  if (!baseOf) return null;
  return (
    <p className="dictionary-base">
      {baseOf === 'spelling'
        ? <>Closest spelling to “{word}”</>
        : <>Base form of “{word}”</>}
      <span className="dictionary-hidden">: {headword}</span>
    </p>
  );
}

function Problem({ title, children, onRetry }: { title: string; children: string; onRetry?: () => void }) {
  return (
    <div className="dictionary-problem">
      <h3>{title}</h3>
      <p>{children}</p>
      {onRetry && <button type="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function Entries({ word, entries }: { word: string; entries: DictionaryEntry[] }) {
  const headings = useRef<(HTMLHeadingElement | null)[]>([]);

  return (
    <>
      {entries.length > 1 && (
        // Buttons, because the lab router reads the address fragment.
        <nav className="dictionary-jump" aria-label="Entries on this page">
          <span>{countOf(entries.length, 'entry', 'entries')}</span>
          {entries.map(({ headword }, index) => (
            <button key={index} type="button" onClick={() => headings.current[index]?.focus()}>{headword}</button>
          ))}
        </nav>
      )}
      {entries.map((entry, index) => (
        <article key={index} className="dictionary-entry">
          <h3 ref={(heading) => { headings.current[index] = heading; }} tabIndex={-1}>{entry.headword}</h3>
          <BaseNote word={word} entry={entry} />
          {entry.groups.map((group) => (
            <SenseGroup key={group.partOfSpeech} group={group} headword={entry.headword} />
          ))}
        </article>
      ))}
    </>
  );
}

function Result({ result, onRetry }: { result: LookupResult; onRetry: () => void }) {
  switch (result.status) {
    case 'found':
      return (
        <>
          {result.functionWord && (
            <p className="dictionary-base">
              This dictionary does not explain grammar words. These entries are other uses of the same spelling.
            </p>
          )}
          <Entries word={result.word} entries={result.entries} />
        </>
      );
    case 'no-entry':
      return result.functionWord ? (
        <Problem title={`“${result.word}” is a grammar word`}>
          This dictionary covers nouns, verbs, adjectives and adverbs, so it has no entry for it.
        </Problem>
      ) : (
        <Problem title={`No entry for “${result.word}”`}>
          The dictionary is working, but this word is not in it. Check the spelling or try a simpler form.
        </Problem>
      );
    case 'no-word':
      return (
        <Problem title="There is no word to look up">
          Type a word with letters, such as “river”.
        </Problem>
      );
    case 'pack-missing':
      return (
        <Problem title="The dictionary is not available here" onRetry={onRetry}>
          {result.reason === 'unreachable'
            ? 'Its files are not saved in this browser and could not be downloaded. Connect to the network and try again.'
            : 'Its files are missing from this copy of the app, so no word can be looked up.'}
        </Problem>
      );
    case 'pack-damaged':
      return (
        <Problem title="The dictionary files are damaged" onRetry={onRetry}>
          A file did not pass its integrity check, so nothing from it is shown. Connect to the internet and try again to download a new copy.
        </Problem>
      );
  }
}

function announce(result: LookupResult) {
  switch (result.status) {
    case 'found': {
      const senses = result.entries.flatMap(({ groups }) => groups.flatMap((group) => group.senses));
      return `${countOf(senses.length, 'sense', 'senses')} under ${result.entries.map(({ headword }) => headword).join(', ')}.`;
    }
    case 'no-entry': return `No entry for ${result.word}.`;
    case 'no-word': return 'There is no word to look up.';
    case 'pack-missing': return 'The dictionary is not available here.';
    case 'pack-damaged': return 'The dictionary files are damaged.';
  }
}

export default function DictionaryPanel() {
  const [text, setText] = useState('');
  const [view, setView] = useState<{ id: number; result: LookupResult } | null>(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [source, setSource] = useState<PackCredits | null>(null);
  const latest = useRef(0);
  const lastInput = useRef('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { void credits().then(setSource); }, []);

  async function find(word: string) {
    const id = latest.current += 1;
    lastInput.current = word;
    setMessage('Looking up…');
    setFailed(false);
    try {
      const result = await lookup(word);
      if (id !== latest.current) return;
      setView({ id, result });
      setMessage(announce(result));
      if (!source) setSource(await credits());
    } catch {
      if (id !== latest.current) return;
      setView(null);
      setMessage('');
      setFailed(true);
    }
  }

  function retry() {
    // The button that had focus leaves the page with the old result.
    input.current?.focus();
    void find(lastInput.current);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim()) void find(text);
  }

  return (
    <section className="dictionary" aria-labelledby="dictionary-title">
      <h2 id="dictionary-title">Dictionary</h2>
      <form role="search" aria-label="Dictionary" onSubmit={submit}>
        <label htmlFor="dictionary-word">Word</label>
        <div className="dictionary-field">
          {/* Browser spell checkers and autofill can send or store what is typed. */}
          <input
            ref={input}
            id="dictionary-word"
            type="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={200}
            required
          />
          <button type="submit" className="primary">Look up</button>
        </div>
      </form>
      <p role="status" className="dictionary-hidden">{message}</p>
      {failed && (
        <p role="alert">
          This browser could not check the dictionary files. Open the app over HTTPS in an up-to-date browser.
        </p>
      )}
      {view && <Result key={view.id} result={view.result} onRetry={retry} />}
      {!view && !failed && (
        <p className="dictionary-hint">
          Any form of a word works: try <i>ran</i>, <i>children</i> or <i>better</i>. Words are looked up on this device.
        </p>
      )}
      {source && (
        <footer className="dictionary-credits">
          <p>
            {source.attribution} {source.changes}{' '}
            <a href={source.licenceUrl}>Read the full licence</a>
          </p>
        </footer>
      )}
    </section>
  );
}
