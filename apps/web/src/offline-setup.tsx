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

function statusText(status: Status, replaced: number) {
  switch (status) {
    case 'checking': return 'Checking the files saved for offline use…';
    case 'preparing': return 'Saving files for offline use…';
    case 'ready': return replaced > 0
      ? `Ready to use offline. ${replaced === 1 ? 'One damaged file was' : `${replaced} damaged files were`} replaced.`
      : 'Ready to use offline.';
    default: return '';
  }
}

export function OfflineSetup() {
  const supported = import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator;
  const [status, setStatus] = useState<Status>(() => supported && labController() ? 'checking' : 'empty');
  const [replaced, setReplaced] = useState(0);
  const [progress, setProgress] = useState<Progress>();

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

  async function prepare() {
    setStatus('preparing');
    setProgress(undefined);
    try {
      await navigator.serviceWorker.register(workerPath, { updateViaCache: 'none' });
      const controller = await waitForControl(AbortSignal.timeout(20_000));
      const report = await askWorker(controller, 'prepare', setProgress);
      setReplaced(report.replaced);
      setStatus(report.state === 'ready' ? 'ready' : 'failed');
    } catch {
      setStatus('failed');
    }
  }

  const buttonLabel = buttonLabels[status];
  return (
    <section aria-labelledby="offline-setup">
      <h2 id="offline-setup">Offline use</h2>
      {supported ? (
        <>
          <p>Save the app, the samples, English text recognition and the dictionary in this browser, so they work without a connection.</p>
          {status === 'incomplete' && (
            <p role="alert">Some files saved for offline use are missing or damaged. Connect to the internet and repair them.</p>
          )}
          {status === 'failed' && (
            <p role="alert">Not all files could be saved. The ones already saved are kept. Check your connection and try again.</p>
          )}
          <div className="controls">
            {/* One button for every step, so it keeps its focus. */}
            {buttonLabel && (
              <ActionButton disabled={status === 'preparing'} onClick={() => void prepare()}>{buttonLabel}</ActionButton>
            )}
            {status === 'preparing' && progress && (
              <>
                <progress aria-label="Offline download" max={progress.totalBytes} value={progress.doneBytes} />
                <span>{megabytes(progress.doneBytes)} of {megabytes(progress.totalBytes)} MB</span>
              </>
            )}
          </div>
          <p role="status">{statusText(status, replaced)}</p>
        </>
      ) : <p>This copy of the app cannot be saved for offline use. That needs the published version at a secure (HTTPS) address.</p>}
    </section>
  );
}
