import { useEffect, useState } from 'react';
import { ActionButton } from './action-button';

type Progress = { doneBytes: number; totalBytes: number };
type Report = {
  state: 'ready' | 'incomplete' | 'empty' | 'failed';
  /** Damaged files that were downloaded again. */
  replaced: number;
};
type Status = Report['state'] | 'checking' | 'preparing';
const workerPath = '/reader-lab-sw.js';
/** Longest silence before setup counts as stalled. The largest single file is about 4 MB. */
const stallMs = 60_000;

function labController() {
  const controller = navigator.serviceWorker.controller;
  return controller && new URL(controller.scriptURL).pathname === workerPath ? controller : null;
}

function waitForControl(signal: AbortSignal) {
  return new Promise<ServiceWorker>((resolve, reject) => {
    const serviceWorkers = navigator.serviceWorker;
    const check = () => {
      const controller = labController();
      if (controller) {
        serviceWorkers.removeEventListener('controllerchange', check);
        signal.removeEventListener('abort', abort);
        resolve(controller);
      }
    };
    const abort = () => {
      serviceWorkers.removeEventListener('controllerchange', check);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    serviceWorkers.addEventListener('controllerchange', check);
    check();
  });
}

function askWorker(worker: ServiceWorker, operation: 'check' | 'prepare', onProgress?: (progress: Progress) => void) {
  return new Promise<Report>((resolve) => {
    const channel = new MessageChannel();
    const finish = (report: Report) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(report);
    };
    const fail = () => finish({ state: 'failed', replaced: 0 });
    let timeout = window.setTimeout(fail, stallMs);
    channel.port1.onmessage = ({ data }: MessageEvent<Report | Progress>) => {
      if ('state' in data) {
        finish(data);
        return;
      }
      window.clearTimeout(timeout);
      timeout = window.setTimeout(fail, stallMs);
      onProgress?.(data);
    };
    try {
      worker.postMessage(`offline-lab:${operation}`, [channel.port2]);
    } catch {
      channel.port2.close();
      fail();
    }
  });
}

function megabytes(bytes: number) {
  return (bytes / 1_000_000).toFixed(1);
}

const buttonLabels: Partial<Record<Status, string>> = {
  empty: 'Save for offline use',
  preparing: 'Saving…',
  ready: 'Check and repair',
  incomplete: 'Repair saved files',
  failed: 'Try again',
};

/** What the last press of the button found. */
type Result = { purpose: 'save' | 'check'; replaced: number };

const updateText = 'A new version of this app is saved too. It starts when you open the app again after closing all its tabs.';

function readyText({ purpose, replaced }: Result) {
  if (replaced > 0) return `Ready to use offline. ${replaced === 1 ? 'One damaged file was' : `${replaced} damaged files were`} replaced.`;
  return purpose === 'check' ? 'Ready to use offline. Every file was checked and none is damaged.' : 'Ready to use offline.';
}

function statusText(status: Status, result: Result) {
  switch (status) {
    case 'checking': return 'Checking the files saved for offline use…';
    case 'preparing': return result.purpose === 'check' ? 'Checking every saved file…' : 'Saving files for offline use…';
    case 'ready': return readyText(result);
    default: return '';
  }
}

/** Calls back once a newer version has saved all its files and waits for this one to close. */
function watchForUpdate(onSaved: () => void) {
  const stop = new AbortController();
  const { signal } = stop;
  void navigator.serviceWorker.getRegistration(workerPath).then((registration) => {
    if (!registration || signal.aborted) return;
    const look = () => {
      // During the very first setup the worker passes through the same state, with none before it.
      if (registration.waiting && registration.active && !signal.aborted) onSaved();
      registration.installing?.addEventListener('statechange', look, { signal });
    };
    registration.addEventListener('updatefound', look, { signal });
    look();
  }, () => undefined);
  return () => stop.abort();
}

export function OfflineSetup() {
  const supported = import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator;
  const [status, setStatus] = useState<Status>(() => supported && labController() ? 'checking' : 'empty');
  const [result, setResult] = useState<Result>({ purpose: 'save', replaced: 0 });
  const [progress, setProgress] = useState<Progress>();
  const [updateSaved, setUpdateSaved] = useState(false);

  useEffect(() => {
    if (!supported) return;
    const worker = labController();
    if (!worker) return;
    let active = true;
    void askWorker(worker, 'check').then(({ state }) => {
      if (active) setStatus(state === 'failed' ? 'incomplete' : state);
    });
    return () => { active = false; };
  }, [supported]);

  const isSetUp = supported && status !== 'empty' && status !== 'preparing';
  useEffect(() => (isSetUp ? watchForUpdate(() => setUpdateSaved(true)) : undefined), [isSetUp]);

  async function prepare() {
    const purpose = status === 'ready' ? 'check' : 'save';
    setResult({ purpose, replaced: 0 });
    setStatus('preparing');
    setProgress(undefined);
    try {
      const registration = await navigator.serviceWorker.register(workerPath, { updateViaCache: 'none' });
      const controller = await waitForControl(AbortSignal.timeout(20_000));
      const report = await askWorker(controller, 'prepare', setProgress);
      setResult({ purpose, replaced: report.replaced });
      setStatus(report.state === 'ready' ? 'ready' : 'failed');
      // The server may only have a newer version, whose files cannot repair this one.
      if (report.state !== 'ready') await registration.update();
    } catch {
      setStatus('failed');
    }
  }

  const isCheck = status === 'preparing' && result.purpose === 'check';
  const buttonLabel = isCheck ? 'Checking…' : buttonLabels[status];
  const isBroken = status === 'incomplete' || status === 'failed';
  return (
    <section aria-labelledby="offline-setup">
      <h2 id="offline-setup">Offline use</h2>
      {supported ? (
        <>
          <p>Save the app, the samples, English text recognition and the dictionary in this browser, so they work without a connection.</p>
          {isBroken && updateSaved && (
            <p role="alert">This version has missing or damaged files, but a new version is saved. Close all tabs of this app and open it again.</p>
          )}
          {status === 'incomplete' && !updateSaved && (
            <p role="alert">Some files saved for offline use are missing or damaged. Connect to the internet and repair them.</p>
          )}
          {status === 'failed' && !updateSaved && (
            <p role="alert">Not all files could be saved. The ones already saved are kept. Check your connection and try again.</p>
          )}
          <div className="controls">
            {/* One button for every step, so it keeps its focus. */}
            {buttonLabel && (
              <ActionButton disabled={status === 'preparing'} onClick={() => void prepare()}>{buttonLabel}</ActionButton>
            )}
            {status === 'preparing' && progress && (
              <>
                <progress aria-label={isCheck ? 'Offline check' : 'Offline download'} max={progress.totalBytes} value={progress.doneBytes} />
                <span>{megabytes(progress.doneBytes)} of {megabytes(progress.totalBytes)} MB</span>
              </>
            )}
          </div>
          <p role="status">{[statusText(status, result), status === 'ready' && updateSaved && updateText].filter(Boolean).join(' ')}</p>
        </>
      ) : <p>This copy of the app cannot be saved for offline use. That needs the published version at a secure (HTTPS) address.</p>}
    </section>
  );
}
