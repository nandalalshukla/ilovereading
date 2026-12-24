/* global console, document, HTMLInputElement, MutationObserver, performance, process, window */
// Times dictionary lookups in Chromium against a running production preview, from
// submitting the form to the result being in the page.
// Usage: node scripts/dictionary-measure.mjs [base URL] [CPU slowdown] [profile folder]
// With a profile folder it runs offline, using a service worker already set up there.
import { cpus, totalmem, release } from 'node:os';
import { chromium } from '@playwright/test';

const [baseURL = 'http://127.0.0.1:4178', slowdown = '1', profile] = process.argv.slice(2);

const words = (
  'time year people way day man thing woman life child world school state family student group country problem hand '
  + 'part place case week company system program question work government number night point home water room mother area '
  + 'money story fact month lot right study book eye job word business issue side kind head house service friend father '
  + 'power hour game line end member law car city community name president team minute idea body information back parent '
  + 'face level office door health person art war history party result change morning reason research girl guy moment air '
  + 'teacher force education foot boy age policy music market sense nation plan college interest death experience effect '
  + 'quiet narrow ancient bright gentle curious solemn weary eager fierce pale swift grave humble distant sudden '
  + 'quickly slowly gladly rarely perhaps almost together always never often twice '
  + 'ran went saw came took gave found thought told felt left brought began kept held wrote stood heard let meant set met '
  + 'paid sat spoke lay led read grew lost fell sent built understood drew broke spent cut rose driven bought wore chosen '
  + 'children women men feet teeth mice geese leaves knives wolves lives countries stories boxes glasses churches heroes '
  + 'running making taking coming going getting looking writing sitting stopping lying dying carried tried hoped planned '
  + 'whispered murmured shivered trembled better best worse worst bigger largest happier earliest further least '
  + 'melancholy ephemeral ubiquitous sagacious lugubrious perspicacious antediluvian photosynthesis mitochondrion '
  + 'ice-cream dog’s o’clock don’t Polish Paris English Monday'
).split(' ');

const browser = profile ? null : await chromium.launch();
const version = browser?.version();

async function openPanel(context) {
  const page = await context.newPage();
  await page.goto(`${baseURL}/app#dictionary`);
  await page.getByRole('link', { name: 'Read the full licence' }).waitFor();
  if (slowdown !== '1') {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: Number(slowdown) });
  }
  return page;
}

function time(page, word) {
  return page.evaluate((value) => new Promise((resolve, reject) => {
    const input = document.querySelector('#dictionary-word');
    const status = document.querySelector('.dictionary [role="status"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    window.setTimeout(() => {
      const start = performance.now();
      let waiting = false;
      const observer = new MutationObserver(() => {
        if (status.textContent === 'Looking up…') { waiting = true; return; }
        if (!waiting) return;
        observer.disconnect();
        const ms = performance.now() - start;
        if (/under|No entry/.test(status.textContent)) resolve({ ms, found: status.textContent.includes('under') });
        else reject(new Error(`${value}: ${status.textContent}`));
      });
      observer.observe(status, { childList: true, characterData: true, subtree: true });
      input.form.requestSubmit();
    });
  }), word);
}

function summary(samples) {
  const sorted = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const at = (share) => Number(sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)].toFixed(1));
  return { lookups: sorted.length, found: samples.filter(({ found }) => found).length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

const cold = [];
const warm = [];
const reading = [];
if (profile) {
  const context = await chromium.launchPersistentContext(profile);
  await context.setOffline(true);
  for (const word of words) {
    const page = await openPanel(context);
    cold.push(await time(page, word));
    warm.push(await time(page, word));
    await page.close();
  }
  await context.close();
} else {
  // A new context per word starts with an empty HTTP cache and empty memory.
  for (const word of words) {
    const context = await browser.newContext();
    const page = await openPanel(context);
    cold.push(await time(page, word));
    warm.push(await time(page, word));
    await context.close();
  }
  const context = await browser.newContext();
  const page = await openPanel(context);
  for (const word of words) reading.push(await time(page, word));
  await context.close();
  await browser.close();
}

console.log(JSON.stringify({
  date: new Date().toISOString().slice(0, 10),
  machine: `${cpus()[0].model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB, Windows build ${release()}`,
  browser: version ? `Chromium ${version}` : 'Chromium from the offline profile',
  cpuSlowdown: Number(slowdown),
  offline: Boolean(profile),
  coldMs: summary(cold),
  warmMs: summary(warm),
  ...(reading.length ? { oneSessionMs: summary(reading) } : {}),
}, null, 2));
