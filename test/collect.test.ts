/** Collection: sources isolated from each other, skipped sources never called, links cleaned. */
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { collectJobs } from '../src/collect.js';
import type { JobSource } from '../src/types.js';
import { makeJob } from './helpers.js';

afterEach(() => mock.restoreAll());

test('a failing source never blocks the others and a skipped one is not called', async () => {
  mock.method(console, 'error', () => {});
  let skippedCalls = 0;
  const working: JobSource = {
    name: 'jobtech',
    fetchJobs: async () => [
      makeJob({ url: 'https://example.se/jobs/1/applications/new?utm_source=ams#apply' }),
    ],
    warnings: () => ['partial answer'],
  };
  const failing: JobSource = {
    name: 'ats',
    fetchJobs: async () => Promise.reject(new Error('board down')),
  };
  const skipped: JobSource = {
    name: 'france-travail',
    skip: () => ({ kind: 'pending-access', reason: 'not granted' }),
    fetchJobs: async () => {
      skippedCalls++;
      return [];
    },
  };
  const { jobs, reports } = await collectJobs([working, failing, skipped], { lookbackDays: 3 });
  assert.deepEqual(
    jobs.map((job) => job.url),
    ['https://example.se/jobs/1'],
  );
  assert.equal(skippedCalls, 0);
  assert.deepEqual(
    reports.map((report) => [report.name, report.status, report.warnings]),
    [
      ['jobtech', 'ok', ['partial answer']],
      ['ats', 'error', []],
      ['france-travail', 'skipped', []],
    ],
  );
  assert.equal(reports[1]!.status === 'error' && reports[1]!.error, 'board down');
});
