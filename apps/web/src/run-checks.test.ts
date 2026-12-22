import { expect, it } from 'vitest';
import { runChecks } from './run-checks';

it('retains each capability result when another check throws or rejects', async () => {
  expect(
    await runChecks([
      ['Canvas', () => true],
      ['Secure context', () => false],
      ['IndexedDB', () => Promise.reject(new Error('Blocked by browser'))],
      ['OPFS', () => { throw new Error('Quota exceeded'); }],
      ['Worker', () => Promise.resolve(true)],
    ]),
  ).toEqual([
    { label: 'Canvas', status: 'Available' },
    { label: 'Secure context', status: 'Unavailable' },
    { label: 'IndexedDB', status: 'Check failed' },
    { label: 'OPFS', status: 'Check failed' },
    { label: 'Worker', status: 'Available' },
  ]);
});
