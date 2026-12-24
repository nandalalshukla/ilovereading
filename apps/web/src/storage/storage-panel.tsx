import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeEvent } from 'react';
import { ActionButton } from '../action-button';
import { displayName } from '../file-name';
import { useKeepFocus } from '../keep-focus';
import {
  cancelCopy, getActivity, pauseProcessing, removeBook, startCheck, startCounting, startImport, startProcessing,
  stopCounting, subscribe,
} from './activity';
import type { Activity } from './activity';
import { explain } from './errors';
import { formatBytes, formatCount, plural } from './format';
import type { StoredBook } from './journal';
import { listLibrary, recoverStorage } from './recover';
import type { LibraryEntry, Recovery } from './recover';
import { StoredPdfView } from './stored-pdf-view';
import './storage.css';

type Library =
  | { state: 'loading' }
  | { state: 'ready'; entries: LibraryEntry[] }
  /** Private browsing and some settings block storage altogether. */
  | { state: 'unavailable' };

export default function StoragePanel() {
  const activity = useSyncExternalStore(subscribe, getActivity);
  const { copying, message, revision } = activity;
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [library, setLibrary] = useState<Library>({ state: 'loading' });
  const [recovery, setRecovery] = useState<Recovery>();
  const [recovered, setRecovered] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [toDelete, setToDelete] = useState<StoredBook>();
  useKeepFocus(panel);

  useEffect(() => {
    // A step that fails here is tried again next time. Whether storage works at all shows below.
    recoverStorage().then(setRecovery, () => undefined).finally(() => setRecovered(true));
  }, []);

  useEffect(() => {
    if (!recovered) return;
    let active = true;
    // Stored files need the private file system and locks, which exist only on secure origins.
    const listed = window.isSecureContext ? listLibrary() : Promise.reject(new Error('Insecure origin'));
    listed.then(
      (entries) => { if (active) setLibrary({ state: 'ready', entries }); },
      () => { if (active) setLibrary({ state: 'unavailable' }); },
    );
    return () => { active = false; };
  }, [recovered, revision]);

  const canAdd = library.state === 'ready' && copying === null;
  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (file && canAdd) void startImport(file);
    event.currentTarget.value = '';
  }

  const entries = library.state === 'ready' ? library.entries : [];
  const open = entries.find((entry) => entry.book.id === openId && canOpen(entry));

  return (
    <section ref={panel} className="storage" aria-labelledby="stored-files">
      <h2 id="stored-files" ref={heading} tabIndex={-1}>Stored files</h2>
      <p>PDFs you add are copied into this browser on this device. Nothing is uploaded, and your original file is not changed.</p>
      {library.state === 'unavailable' && (
        <p role="alert">{explain('unavailable', '')} You can still read a PDF in the Reader without storing it.</p>
      )}
      <div className="controls">
        <label>
          Add a PDF
          {/* Really disabled only when storage never works. While copying it has to keep its focus. */}
          <input
            type="file" accept="application/pdf,.pdf"
            disabled={library.state !== 'ready'} aria-disabled={!canAdd || undefined}
            onClick={(event) => { if (!canAdd) event.preventDefault(); }}
            onChange={chooseFile}
          />
        </label>
      </div>
      <p role="status">{copying ? copyingText(copying) : message?.tone === 'info' && message.text}</p>
      {copying && <CopyProgress copying={copying} />}
      {message?.tone === 'error' && !message.bookId && <p role="alert">{message.text}</p>}
      {recovery && <RecoveryNotice recovery={recovery} onDismiss={() => setRecovery(undefined)} />}

      {library.state === 'loading' && <p>Looking for stored files…</p>}
      {library.state === 'ready' && entries.length === 0 && !copying && (
        <p className="storage-muted">No files are stored yet.</p>
      )}
      {entries.length > 0 && (
        <ul className="storage-list" aria-label="Stored files">
          {entries.map((entry) => (
            <BookItem
              key={entry.book.id} entry={entry} activity={activity} isOpen={entry.book.id === open?.book.id}
              onOpen={() => setOpenId(entry.book.id)} onDelete={() => setToDelete(entry.book)}
            />
          ))}
        </ul>
      )}
      {open && (
        <StoredPdfView
          key={open.book.id} book={open.book}
          onClose={() => {
            setOpenId(undefined);
            heading.current?.focus();
          }}
        />
      )}
      {toDelete && (
        <DeleteDialog
          book={toDelete}
          onCancel={() => setToDelete(undefined)}
          onConfirm={() => {
            setToDelete(undefined);
            void removeBook(toDelete);
            heading.current?.focus();
          }}
        />
      )}
      {library.state !== 'unavailable' && <StorageUse revision={revision} />}
    </section>
  );
}

/** Whether PDF.js has a chance with this file. */
const isReadable = ({ problem }: StoredBook) => problem !== 'password' && problem !== 'unreadable-pdf';
const isStored = ({ health }: LibraryEntry) => health === 'ok' || health === 'unknown';
const canOpen = (entry: LibraryEntry) => isStored(entry) && isReadable(entry.book);

function lastingProblem({ book, health }: LibraryEntry) {
  if (health === 'unknown') return 'The browser could not look up the stored copy. Reload to try again.';
  const code = health === 'ok' ? book.problem : health;
  return code ? explain(code, displayName(book.name)) : null;
}

type Copying = NonNullable<Activity['copying']>;

function copyingText({ name, purpose, progress, cancelling }: Copying) {
  const shown = displayName(name);
  if (cancelling) return 'Stopping…';
  if (purpose === 'check') return `Checking ${shown}…`;
  if (progress?.phase === 'checking') return `Checking the copy of ${shown}…`;
  if (progress?.phase === 'comparing') return `This PDF is already stored. Checking the stored copy…`;
  return `Copying ${shown}…`;
}

function CopyProgress({ copying }: { copying: Copying }) {
  const { progress, purpose, cancelling } = copying;
  return (
    <div className="storage-progress">
      <progress
        aria-label={!progress || progress.phase === 'copying' ? 'Copy progress' : 'Check progress'}
        max={progress?.total ?? 1} value={progress?.bytes}
      />
      <span className="storage-muted">
        {progress ? `${formatBytes(progress.bytes)} of ${formatBytes(progress.total)}` : 'Starting…'}
      </span>
      <ActionButton disabled={cancelling} onClick={cancelCopy}>
        {purpose === 'import' ? 'Cancel import' : 'Cancel check'}
      </ActionButton>
    </div>
  );
}

function RecoveryNotice({ recovery, onDismiss }: { recovery: Recovery; onDismiss: () => void }) {
  if (recovery.discarded.length + recovery.finished.length === 0) return null;
  return (
    <div className="storage-notice" role="status">
      {recovery.discarded.map((name, index) => (
        <p key={`d${index}`}>Adding {displayName(name)} was interrupted, so the partial copy was removed. Add it again to store it.</p>
      ))}
      {recovery.finished.map((name, index) => (
        <p key={`f${index}`}>Adding {displayName(name)} was interrupted at the last step. It is now stored.</p>
      ))}
      <button type="button" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

/** Says "all" only when nothing is known to be missing. */
function savedText({ failedPages, damagedPages = 0 }: StoredBook, done: number, total: number) {
  const saved = Math.max(0, done - failedPages);
  return [
    `Text saved for ${saved === total && damagedPages === 0 ? 'all' : `${formatCount(saved)} of`} ${plural(total, 'page')}.`,
    ...(failedPages > 0 ? [`${plural(failedPages, 'page')} could not be read.`] : []),
    ...(damagedPages > 0 ? [`${plural(damagedPages, 'page')} ${damagedPages === 1 ? 'is' : 'are'} damaged, so text may be missing.`] : []),
  ].join(' ');
}

function BookItem({ entry, activity, isOpen, onOpen, onDelete }: {
  entry: LibraryEntry;
  activity: Activity;
  isOpen: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { book } = entry;
  const { message } = activity;
  const running = activity.processing?.bookId === book.id ? activity.processing : undefined;
  const isCounting = activity.counting.has(book.id);
  const done = running?.done ?? book.processedPages;
  const total = running?.total ?? book.pageCount;
  const finished = total !== null && done >= total;
  const labelId = `book-${book.id}`;
  const newProblem = message?.tone === 'error' && message.bookId === book.id ? message.text : null;
  const problem = newProblem ?? (isCounting ? null : lastingProblem(entry));
  const pages = total !== null ? plural(total, 'page') : isCounting ? 'counting pages…' : 'pages not counted';
  return (
    <li>
      <h3 id={labelId} tabIndex={-1}>{displayName(book.name)}</h3>
      <p className="storage-muted">
        {formatBytes(book.size)}{(total !== null || canOpen(entry)) && `, ${pages}`}
      </p>
      {problem && <p className="storage-error" role={newProblem ? 'alert' : undefined}>{problem}</p>}
      {running && (
        <div className="storage-progress">
          <progress aria-label="Text extraction progress" max={total ?? 1} value={total === null ? undefined : done} />
        </div>
      )}
      {total !== null && (running || done > 0) && (
        <p>{savedText(book, done, total)}</p>
      )}
      <div className="controls" role="group" aria-labelledby={labelId}>
        {canOpen(entry) && <ActionButton key="open" disabled={isOpen} onClick={onOpen}>Open</ActionButton>}
        {canOpen(entry) && !finished && (running ? (
          <ActionButton key="extract" onClick={() => void pauseProcessing()}>Pause extraction</ActionButton>
        ) : (
          <ActionButton key="extract" disabled={activity.processing !== null} onClick={() => startProcessing(book)}>
            {done > 0 ? 'Resume extraction' : 'Extract text'}
          </ActionButton>
        ))}
        {canOpen(entry) && total === null && (isCounting ? (
          <ActionButton key="count" onClick={() => stopCounting(book.id)}>Stop counting</ActionButton>
        ) : (
          <ActionButton key="count" onClick={() => void startCounting(book)}>Count pages</ActionButton>
        ))}
        {isStored(entry) && book.problem !== 'unreadable-pdf' && (
          <ActionButton key="check" disabled={activity.copying !== null} onClick={() => void startCheck(book)}>
            Check file
          </ActionButton>
        )}
        <ActionButton key="delete" className="danger" onClick={onDelete}>Delete</ActionButton>
      </div>
    </li>
  );
}

function DeleteDialog({ book, onCancel, onConfirm }: {
  book: StoredBook;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="storage-dialog" aria-labelledby="delete-title" onClose={onCancel}>
      <h3 id="delete-title">Delete this stored file?</h3>
      <p>{displayName(book.name)} and its saved text will be removed from this browser. Your original file is not affected.</p>
      <div className="controls">
        <button type="button" autoFocus onClick={() => dialog.current?.close()}>Keep file</button>
        <button type="button" className="primary danger" onClick={onConfirm}>Delete file</button>
      </div>
    </dialog>
  );
}

function StorageUse({ revision }: { revision: number }) {
  const [estimate, setEstimate] = useState<StorageEstimate>();
  const [persistent, setPersistent] = useState<boolean>();
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    let active = true;
    navigator.storage.estimate().then((value) => { if (active) setEstimate(value); }, () => undefined);
    navigator.storage.persisted().then((value) => { if (active) setPersistent(value); }, () => undefined);
    return () => { active = false; };
  }, [revision]);

  async function requestPersistence() {
    const granted = await navigator.storage.persist().catch(() => false);
    setPersistent(granted);
    setRefused(!granted);
  }

  return (
    <section aria-labelledby="storage-use">
      <h3 id="storage-use">Storage on this device</h3>
      {estimate?.usage !== undefined && estimate.quota !== undefined && (
        <p>
          This site uses about {formatBytes(estimate.usage)}, including files saved for offline use.
          The browser allows up to about {formatBytes(estimate.quota)}.
        </p>
      )}
      {persistent === true && (
        <p>The browser will keep stored files when the device runs low on space. Clearing site data still removes them.</p>
      )}
      {persistent === false && (
        <>
          <p>The browser may remove stored files when the device runs low on space. Keep your originals.</p>
          <button type="button" onClick={() => void requestPersistence()}>Ask the browser to keep files</button>
        </>
      )}
      <p role="status">{refused && 'The browser did not agree. Some browsers only allow this for installed or often used sites.'}</p>
    </section>
  );
}
