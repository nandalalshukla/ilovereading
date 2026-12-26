import { useState } from 'react';
import { ActionButton } from './action-button';
import { checkBrowser } from './browser-checks';

export function BrowserChecks() {
  const [results, setResults] = useState<Awaited<ReturnType<typeof checkBrowser>>>();
  const [running, setRunning] = useState(false);

  async function runBrowserChecks() {
    setRunning(true);
    try {
      setResults(await checkBrowser());
    } finally {
      setRunning(false);
    }
  }

  return (
    <section aria-labelledby="browser-checks">
      <h2 id="browser-checks">This browser</h2>
      <p>Check that this browser can do what the reader needs to open, store and recognise PDFs on this device.</p>
      <ActionButton className="primary" disabled={running} onClick={() => void runBrowserChecks()}>
        {running ? 'Checking…' : 'Check this browser'}
      </ActionButton>
      <p role="status">{results && !running ? 'All checks finished.' : ''}</p>
      {results && (
        <dl>
          {results.map(({ label, status }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{status}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
