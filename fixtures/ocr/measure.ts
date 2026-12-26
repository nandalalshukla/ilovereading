// Measures OCR error rates and time in Chromium. Run `node fixtures/ocr/measure.ts`.
// Writes raw numbers to .cache/ocr-quality.json and prints Markdown tables.
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { errorRates } from '../../apps/web/src/ocr/quality/error-rates.ts';
import { openCorpusFile, readCorpus, serveHarness } from './harness-server.ts';

const resolutions = [144, 200, 300];
const repeats = 3;
const stressed = ['clean-book', 'two-column'];
const stress = [
  ...[50, 60, 70, 85, 100].flatMap((dpi) => [0, 15, 30, 45].map((noise) => ({ dpi, noise, shadow: 0 }))),
  ...[0.2, 0.4, 0.6, 0.8].map((shadow) => ({ dpi: 150, noise: 0, shadow })),
];

type Word = { text: string; confidence: number; correct: boolean };
type Reading = { label: string; cleaned: boolean; cer: number; wer: number; confidence: number; words: Word[] };

const cache = fileURLToPath(new URL('../../.cache/', import.meta.url));
await mkdir(cache, { recursive: true });

function score(label: string, truth: string, cleaned: boolean, runs: { text: string; confidence?: number }[]): Reading {
  const { cer, wer, correct } = errorRates(truth, runs.map(({ text }) => text));
  const words = runs.map(({ text, confidence = 0 }, index) => ({ text, confidence, correct: correct[index] === true }));
  const characters = words.reduce((sum, { text }) => sum + text.length, 0);
  const confidence = words.reduce((sum, word) => sum + word.confidence * word.text.length, 0) / (characters || 1);
  return { label, cleaned, cer, wer, confidence, words };
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN;

const server = await serveHarness(`${cache}ocr-harness`);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const corpus = await readCorpus();
  const machine = `${cpus()[0]?.model.trim()}, ${process.platform}, Chromium ${browser.version()}`;
  console.log(`${new Date().toISOString()} ${machine}\n`);

  console.log('| Category | dpi | CER | WER | Mean confidence | Cleaned | Warm seconds | First-page seconds |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  const readings: (Reading & { dpi: number; seconds: number[]; firstSeconds: number })[] = [];
  for (const item of corpus) {
    for (const dpi of resolutions) {
      const page = await browser.newPage();
      await page.goto(server.url);
      await openCorpusFile(page, item);
      const read = () => page.evaluate((options) => window.ocrHarness.read(1, options), { dpi, maxPixels: 9_000_000 });
      const first = await read();
      if (first.error) throw new Error(`${item.name} at ${dpi} dpi: ${first.error}`);
      const seconds: number[] = [];
      for (let i = 0; i < repeats; i += 1) seconds.push((await read()).seconds);
      const reading = { ...score(item.name, item.text, first.report.cleaned, first.page.runs), dpi, seconds, firstSeconds: first.seconds };
      readings.push(reading);
      console.log(`| ${item.name} | ${dpi} | ${percent(reading.cer)} | ${percent(reading.wer)} | ${
        reading.confidence.toFixed(1)} | ${reading.cleaned ? 'yes' : 'no'} | ${median(seconds).toFixed(1)} | ${first.seconds.toFixed(1)} |`);
      await page.close();
    }
  }

  console.log('\n| Stress page | Scan dpi | Noise | Shadow | CER | WER | Mean confidence | Cleaned |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  const stressReadings: (Reading & { dpi: number; noise: number; shadow: number })[] = [];
  const page = await browser.newPage();
  await page.goto(server.url);
  for (const item of corpus.filter(({ name }) => stressed.includes(name))) {
    await openCorpusFile(page, item);
    for (const level of stress) {
      const { runs, cleaned } = await page.evaluate((options) => window.ocrHarness.readDegraded(1, options), level);
      const reading = { ...score(item.name, item.text, cleaned, runs), ...level };
      stressReadings.push(reading);
      console.log(`| ${item.name} | ${level.dpi} | ${level.noise} | ${level.shadow} | ${percent(reading.cer)} | ${
        percent(reading.wer)} | ${reading.confidence.toFixed(1)} | ${cleaned ? 'yes' : 'no'} |`);
    }
  }

  const everything = [...readings, ...stressReadings];
  const words = everything.flatMap((reading) => reading.words);
  console.log('\n| Word confidence | Words | Wrong |\n| --- | --- | --- |');
  for (const [low, high] of [[0, 30], [30, 50], [50, 60], [60, 70], [70, 80], [80, 90], [90, 95], [95, 101]] as const) {
    const bucket = words.filter(({ confidence }) => confidence >= low && confidence < high);
    const wrong = bucket.filter(({ correct }) => !correct).length;
    console.log(`| ${low}–${Math.min(high, 100)} | ${bucket.length} | ${percent(wrong / (bucket.length || 1))} |`);
  }

  console.log('\n| Page mean confidence below | Bad pages caught (CER > 5%) | Good pages flagged (CER ≤ 2%) |');
  console.log('| --- | --- | --- |');
  const bad = everything.filter(({ cer }) => cer > 0.05);
  const good = everything.filter(({ cer }) => cer <= 0.02);
  for (const threshold of [60, 65, 70, 75, 80, 85, 90]) {
    const flagged = (pages: Reading[]) => pages.filter(({ confidence }) => confidence < threshold).length;
    console.log(`| ${threshold} | ${flagged(bad)} of ${bad.length} | ${flagged(good)} of ${good.length} |`);
  }
  await writeFile(`${cache}ocr-quality.json`, JSON.stringify({ machine, readings, stressReadings }, null, 1));
} finally {
  await browser.close();
  await server.close();
}
