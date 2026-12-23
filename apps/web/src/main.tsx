import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { checkBrowser } from './browser-checks';
import { PdfInspector } from './pdf-inspector';
import { OfflineSetup } from './offline-setup';
import './style.css';

function ReaderLab() {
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
    <main>
      <h1>PDF Reader Lab</h1>
      <PdfInspector />
      <OfflineSetup />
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
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<ReaderLab />);
