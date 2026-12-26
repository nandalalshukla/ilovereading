// Measures the Storage panel with the files from large-pdf.mjs in a real browser.
// Usage: node scripts/large-pdf-measure.mjs <app origin> [chromium|firefox|webkit] [preset ...]
// Chromium also reports process memory (Windows and Linux). Numbers are for this machine only.
import { spawn } from 'node:child_process';
import console from 'node:console';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { createInterface } from 'node:readline';
import * as playwright from '@playwright/test';
import { generate, largePdfDirectory, presets } from './large-pdf.mjs';

const [origin, browserName = 'chromium', ...requested] = process.argv.slice(2);
if (!origin || !['chromium', 'firefox', 'webkit'].includes(browserName)) {
  throw new Error('Usage: node scripts/large-pdf-measure.mjs <app origin> [chromium|firefox|webkit] [preset ...]');
}
const names = requested.length > 0 ? requested : Object.keys(presets);
const patience = { timeout: 600_000 };
const mebibytes = (bytes) => Math.round(bytes / 1024 / 1024);
const rounded = (ms) => Math.round(ms);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Samples one process about five times a second and keeps the peak since the last reset. */
async function watchProcess(pid) {
  const windows = platform() === 'win32';
  const child = windows
    ? spawn('powershell', ['-NoProfile', '-Command',
      `while ($p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { "$($p.WorkingSet64) $($p.PrivateMemorySize64)"; Start-Sleep -Milliseconds 150 }`])
    : spawn('sh', ['-c', `while ps -o rss= -p ${pid}; do sleep 0.15; done`]);
  let last = { residentMiB: 0, privateMiB: 0 };
  let peak = last;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    const [resident = 0, committed = 0] = line.trim().split(/\s+/).map(Number);
    last = { residentMiB: mebibytes(windows ? resident : resident * 1024), privateMiB: mebibytes(committed) };
    peak = {
      residentMiB: Math.max(peak.residentMiB, last.residentMiB),
      privateMiB: Math.max(peak.privateMiB, last.privateMiB),
    };
  });
  await once(lines, 'line');
  return {
    reset() { peak = last; },
    read: () => ({ now: last, peak }),
    stop: () => child.kill(),
  };
}

async function rendererPid(browser) {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  // The page under test is the only one that has done any work.
  return processInfo.filter(({ type }) => type === 'renderer').sort((a, b) => b.cpuTime - a.cpuTime)[0].id;
}

async function measure(name) {
  const path = join(largePdfDirectory, `${name}.pdf`);
  if (!existsSync(path)) await generate(name);
  const { pageCount } = presets[name];
  const profile = await mkdtemp(join(tmpdir(), 'rm-'));
  const context = await playwright[browserName].launchPersistentContext(profile, { baseURL: origin });
  const page = context.pages()[0] ?? await context.newPage();
  let memory;
  try {
    await page.goto('/app#storage');
    const input = page.getByLabel('Add a PDF');
    await page.locator('input[type=file]:enabled').waitFor();
    const session = browserName === 'chromium' ? await context.newCDPSession(page) : undefined;
    if (session) memory = await watchProcess(await rendererPid(context.browser()));
    const result = { file: name, browser: `${browserName} ${context.browser()?.version() ?? ''}` };

    const pageHeap = async () => {
      if (!session) return undefined;
      const { usedSize } = await session.send('Runtime.getHeapUsage');
      return mebibytes(usedSize);
    };
    const stage = async (label, run) => {
      await page.waitForTimeout(1000);
      memory?.reset();
      const started = performance.now();
      const details = await run();
      const ms = rounded(performance.now() - started);
      const pageHeapMiB = await pageHeap();
      await page.waitForTimeout(500);
      result[label] = { ms, ...details, ...(memory && { pageHeapMiB, ...memory.read() }) };
    };

    await stage('idle', async () => ({}));
    await stage('import', async () => {
      await input.setInputFiles(path);
      // The copy is verified at this point. PDF.js then opens it to count the pages.
      await page.locator('progress[aria-label="Check progress"]').evaluate((progress) => new Promise((resolve) => {
        const timer = globalThis.setInterval(() => {
          if (progress.value < progress.max) return;
          globalThis.clearInterval(timer);
          resolve();
        }, 5);
      }), undefined, patience);
      const peakWhileCopying = memory?.read().peak;
      await page.getByRole('status').filter({ hasText: `Added ${name}.pdf.` }).waitFor(patience);
      const timings = await page.evaluate(() => Object.fromEntries(
        globalThis.performance.getEntriesByType('measure').map((entry) => [entry.name, Math.round(entry.duration)]),
      ));
      return { ...timings, ...(peakWhileCopying && { peakWhileCopying }) };
    });

    const image = (number) => page.getByRole('img', {
      name: `Page ${number.toLocaleString('en')} of ${pageCount.toLocaleString('en')}`, exact: true,
    });
    await stage('firstPage', async () => {
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await image(1).waitFor(patience);
      return {};
    });
    await stage('jumps', async () => {
      const times = [];
      for (let jump = 1; jump <= 20; jump += 1) {
        const number = 1 + ((jump * 617) % pageCount);
        await page.getByRole('spinbutton', { name: 'Page' }).fill(String(number));
        const started = performance.now();
        await page.getByRole('button', { name: 'Go', exact: true }).click();
        await image(number).waitFor(patience);
        times.push(performance.now() - started);
      }
      return { medianMs: rounded(median(times)), slowestMs: rounded(Math.max(...times)) };
    });
    await page.getByRole('button', { name: 'Close file' }).click();
    await stage('extractText', async () => {
      await page.getByRole('button', { name: 'Extract text' }).click();
      await page.getByText(`Text saved for all ${pageCount.toLocaleString('en')} pages.`).waitFor(patience);
      return {};
    });
    return result;
  } finally {
    memory?.stop();
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

console.log(`${new Date().toISOString().slice(0, 10)}, ${platform()} ${release()}, ${cpus()[0]?.model.trim()}, ${mebibytes(totalmem())} MiB RAM`);
for (const name of names) console.log(JSON.stringify(await measure(name)));
