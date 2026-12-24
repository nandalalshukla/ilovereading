import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeEvent } from 'react';
import {
  cancelCopy, getActivity, pauseProcessing, removeBook, showMessage, startCheck, startImport, startProcessing, subscribe,
} from './activity';
import type { Activity } from './activity';
import { toStorageError } from './errors';
import { formatBytes, formatCount, plural } from './format';
import type { StoredBook } from './journal';
import { listLibrary, recoverStorage } from './recover';
import type { LibraryEntry, Recovery } from './recover';
import { StoredPdfView } from './stored-pdf-view';
import './storage.css';

export default function StoragePanel() {
  const activity = useSyncExternalStore(subscribe, getActivity);
  const { copying, message, revision } = activity;
  const heading = useRef<HTMLHeadingElement>(null);
  const [library, setLibrary] = useState<LibraryEntry[]>();
  const [recovery, setRecovery] = useState<Recovery>();
  const [recovered, setRecovered] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [toDelete, setToDelete] = useState<StoredBook>();

  useEffect(() => {
    recoverStorage()
      .then(setRecovery)
      .catch((error: unknown) => showMessage({ tone: 'error', text: toStorageError(error).message }))
      .finally(() => setRecovered(true));
  }, []);

  useEffect(() => {
    if (!recovered) return;
    let active = true;
    listLibrary().then((entries) => { if (active) setLibrary(entries); }).catch((error: unknown) => {
      if (active) showMessage({ tone: 'error', text: toStorageError(error).message });
    });
    return () => { active = false; };
  }, [recovered, revision]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (file) void startImport(file);
    event.currentTarget.value = '';
  }

  const open = library?.find(({ book, health }) => book.id === openId && canOpen(health));

  return (
    <section className="storage" aria-labelledby="storage">
      <h2 id="storage" ref={heading} tabIndex={-1}>Stored files</h2>
      <p>PDFs you add are copied into this browser on this device. Nothing is uploaded, and your original file is not changed.</p>
      <div className="controls">
        <label>
          Add a PDF
          <input type="file" accept="application/pdf,.pdf" disabled={copying !== null || !recovered} onChange={chooseFile} />
        </label>
      </div>
      <p role="status">{copying ? copyingText(copying) : message?.tone === 'info' && message.text}</p>
      {copying && <CopyProgress copying={copying} />}
      {message?.tone === 'error' && <p role="alert" className="storage-error">{message.text}</p>}
      {recovery && <RecoveryNotice recovery={recovery} onDismiss={() => setRecovery(undefined)} />}

      {!library && !message && <p>Looking for stored files…</p>}
      {library?.length === 0 && !copying && <p className="storage-muted">No files are stored yet.</p>}
      {library && library.length > 0 && (
        <ul className="storage-list" aria-label="Stored files">
          {library.map((entry) => (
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
      <StorageUse revision={revision} />
    </section>
  );
}

const canOpen = (health: LibraryEntry['health']) => health === 'ok' || health === 'unknown';

type Copying = NonNullable<Activity['copying']>;

function copyingText({ name, purpose, progress, cancelling }: Copying) {
  if (cancelling) return 'Stopping…';
  if (purpose === 'check') return `Checking ${name}…`;
  if (progress?.phase === 'checking') return `Checking the copy of ${name}…`;
  return `Copying ${name}…`;
}

function CopyProgress({ copying }: { copying: Copying }) {
  const { progress, purpose, cancelling } = copying;
  return (
    <div className="storage-progress">
      <progress
        aria-label={purpose === 'check' || progress?.phase === 'checking' ? 'Check progress' : 'Copy progress'}
        max={progress?.total ?? 1} value={progress?.bytes}
      />
      <span className="storage-muted">
        {progress ? `${formatBytes(progress.bytes)} of ${formatBytes(progress.total)}` : 'Starting…'}
      </span>
      <button type="button" disabled={cancelling} onClick={cancelCopy}>
        {purpose === 'import' ? 'Cancel import' : 'Cancel check'}
      </button>
    </div>
  );
}

function RecoveryNotice({ recovery, onDismiss }: { recovery: Recovery; onDismiss: () => void }) {
  if (recovery.discarded.length + recovery.finished.length === 0) return null;
  return (
    <div className="storage-notice" role="status">
      {recovery.discarded.map((name, index) => (
        <p key={`d${index}`}>Adding {name} was interrupted, so the partial copy was removed. Add it again to store it.</p>
      ))}
      {recovery.finished.map((name, index) => (
        <p key={`f${index}`}>Adding {name} was interrupted at the last step. It is now stored.</p>
      ))}
      <button type="button" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function BookItem({ entry: { book, health }, activity, isOpen, onOpen, onDelete }: {
  entry: LibraryEntry;
  activity: Activity;
  isOpen: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const running = activity.processing?.bookId === book.id ? activity.processing : undefined;
  const done = running?.done ?? book.processedPages;
  const total = running?.total ?? book.pageCount;
  const finished = total !== null && done >= total;
  const labelId = `book-${book.id}`;
  return (
    <li>
      <h3 id={labelId}>{book.name}</h3>
      <p className="storage-muted">
        {formatBytes(book.size)}, {total === null ? 'pages not counted' : plural(total, 'page')}
      </p>
      {health === 'missing' && <p className="storage-error">{'The stored copy is gone. Add the original PDF again to repair it, or delete this entry.'}</p>}
      {health === 'damaged' && <p className="storage-error">{'The stored copy is damaged. Add the original PDF again to repair it, or delete this entry.'}</p>}
      {health === 'unknown' && <p className="storage-error">The browser could not look up the stored copy. Reload to try again.</p>}
      {running && (
        <div className="storage-progress">
          <progress aria-label="Text extraction progress" max={total ?? 1} value={total === null ? undefined : done} />
        </div>
      )}
      {total !== null && (running || done > 0) && (
        <p>
          {finished
            ? `Text saved for all ${plural(total, 'page')}.`
            : `Text saved for ${formatCount(done)} of ${plural(total, 'page')}.`}
          {book.failedPages > 0 && ` ${plural(book.failedPages, 'page')} could not be read.`}
        </p>
      )}
      <div className="controls" role="group" aria-labelledby={labelId}>
        {canOpen(health) && <button type="button" disabled={isOpen} onClick={onOpen}>Open</button>}
        {canOpen(health) && !finished && (running ? (
          <button type="button" onClick={() => void pauseProcessing()}>Pause extraction</button>
        ) : (
          <button type="button" disabled={activity.processing !== null} onClick={() => startProcessing(book)}>
            {done > 0 ? 'Resume extraction' : 'Extract text'}
          </button>
        ))}
        {canOpen(health) && (
          <button type="button" disabled={activity.copying !== null} onClick={() => void startCheck(book)}>Check file</button>
        )}
        <button type="button" onClick={onDelete}>Delete</button>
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
      <p>{book.name} and its saved text will be removed from this browser. Your original file is not affected.</p>
      <div className="controls">
        <button type="button" autoFocus onClick={() => dialog.current?.close()}>Keep file</button>
        <button type="button" className="storage-danger" onClick={onConfirm}>Delete file</button>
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
          This site uses about {formatBytes(estimate.usage)}, including offline lab files.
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
