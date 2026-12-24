import { useState } from 'react';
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
      <h2 id="browser-checks">Browser compatibility</h2>
      <p>Check the browser features needed for local PDF processing and storage.</p>
      <button type="button" disabled={running} onClick={() => void runBrowserChecks()}>
        {running ? 'Checking browser…' : 'Run browser checks'}
      </button>
      <p role="status">{results && !running ? 'Browser checks complete.' : ''}</p>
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
