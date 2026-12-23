import { useEffect, useState } from 'react';

type Status = 'idle' | 'preparing' | 'ready' | 'error';
const workerPath = '/reader-lab-sw.js';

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

function requestCacheStatus(worker: ServiceWorker, operation: 'check' | 'prepare') {
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const finish = (ready: boolean) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(ready);
    };
    const timeout = window.setTimeout(() => finish(false), 20_000);
    channel.port1.onmessage = ({ data }) => finish(data === true);
    try {
      worker.postMessage(`offline-lab:${operation}`, [channel.port2]);
    } catch {
      channel.port2.close();
      finish(false);
    }
  });
}

export function OfflineSetup() {
  const [status, setStatus] = useState<Status>('idle');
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
    try {
      await navigator.serviceWorker.register(workerPath, { updateViaCache: 'none' });
      const controller = await waitForControl(AbortSignal.timeout(20_000));
      setStatus(await requestCacheStatus(controller, 'prepare') ? 'ready' : 'error');
    } catch {
      setStatus('error');
    }
  }

  return (
    <section aria-labelledby="offline-setup">
      <h2 id="offline-setup">Offline lab</h2>
      {supported ? (
        <>
          <p>Save the lab, samples, and English OCR assets for offline use on this browser.</p>
          {(status === 'idle' || status === 'preparing' || status === 'error') && (
            <button type="button" disabled={status === 'preparing'} onClick={() => void prepare()}>
              Prepare offline lab
            </button>
          )}
          {status === 'preparing' && <p role="status">Saving lab assets…</p>}
          {status === 'ready' && <p role="status">Offline lab assets are available.</p>}
          {status === 'error' && <p role="alert">Offline setup could not finish. Connect to the network and retry.</p>}
        </>
      ) : <p>Offline setup requires a production build on HTTPS or loopback.</p>}
    </section>
  );
}
