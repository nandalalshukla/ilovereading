import { useEffect, useState } from 'react';

type Status = 'idle' | 'preparing' | 'ready' | 'error';
type Progress = { savedBytes: number; totalBytes: number };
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

function requestCacheStatus(
  worker: ServiceWorker,
  operation: 'check' | 'prepare',
  onProgress?: (progress: Progress) => void,
) {
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const finish = (ready: boolean) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(ready);
    };
    let timeout = window.setTimeout(() => finish(false), stallMs);
    channel.port1.onmessage = ({ data }: MessageEvent<boolean | Progress>) => {
      if (typeof data === 'boolean') {
        finish(data);
        return;
      }
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => finish(false), stallMs);
      onProgress?.(data);
    };
    try {
      worker.postMessage(`offline-lab:${operation}`, [channel.port2]);
    } catch {
      channel.port2.close();
      finish(false);
    }
  });
}

function megabytes(bytes: number) {
  return (bytes / 1_000_000).toFixed(1);
}

export function OfflineSetup() {
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<Progress>();
  const supported = import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator;

  useEffect(() => {
    if (!supported) return;
    const worker = labController();
    if (!worker) return;
    let active = true;
    void requestCacheStatus(worker, 'check').then((ready) => {
      if (active && ready) setStatus((current) => current === 'idle' ? 'ready' : current);
    });
    return () => { active = false; };
  }, [supported]);

  async function prepare() {
    setStatus('preparing');
    setProgress(undefined);
    try {
      await navigator.serviceWorker.register(workerPath, { updateViaCache: 'none' });
      const controller = await waitForControl(AbortSignal.timeout(20_000));
      setStatus(await requestCacheStatus(controller, 'prepare', setProgress) ? 'ready' : 'error');
    } catch {
      setStatus('error');
    }
  }

  return (
    <section aria-labelledby="offline-setup">
      <h2 id="offline-setup">Offline lab</h2>
      {supported ? (
        <>
          <p>Save the lab, samples, English OCR and dictionary in this browser so they work without a connection.</p>
          {(status === 'idle' || status === 'preparing' || status === 'error') && (
            <button type="button" disabled={status === 'preparing'} onClick={() => void prepare()}>
              Prepare offline lab
            </button>
          )}
          {status === 'preparing' && (
            <>
              <p role="status">Saving lab assets…</p>
              {progress && (
                <p className="controls">
                  <progress aria-label="Offline download" max={progress.totalBytes} value={progress.savedBytes} />
                  <span>{megabytes(progress.savedBytes)} of {megabytes(progress.totalBytes)} MB</span>
                </p>
              )}
            </>
          )}
          {status === 'ready' && <p role="status">Offline lab assets are available.</p>}
          {status === 'error' && <p role="alert">Offline setup could not finish. Files already saved are kept. Check your connection and try again.</p>}
        </>
      ) : <p>Offline setup requires a production build on HTTPS or loopback.</p>}
    </section>
  );
}
