/** Selection of the candidates of a run: scoring, deduplication, history and counts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectCandidates } from '../src/run.js';
import { updateSeen } from '../src/seen.js';
import { makeJob } from './helpers.js';

const STACK = 'TypeScript, React, Node.js.';

const collected = [
  makeJob({ id: 'jobtech:1', description: STACK }),
  makeJob({
    id: 'ats:deploja:1',
    source: 'ats',
    company: 'Deploja',
    url: 'https://deploja.se/jobs/1',
    description: STACK,
  }),
  makeJob({ id: 'jobtech:2', title: 'Säljare', company: 'Other AB' }),
  makeJob({ id: 'jobtech:3', title: 'Lagerarbetare', company: 'Other AB', description: '' }),
  makeJob({
    id: 'jobtech:4',
    title: 'Utvecklare',
    company: 'Third AB',
    description: 'Fully remote.',
  }),
  makeJob({
    id: 'jobtech:5',
    title: 'Backendutvecklare',
    company: 'Sent AB',
    description: 'Node.js',
  }),
];

const seen = updateSeen({}, [collected[5]!], new Date());

test('candidates are new jobs kept by keywords, and every other job is counted once', () => {
  const { fresh, candidates, stats } = selectCandidates(collected, seen, false);
  assert.deepEqual(
    candidates.map((job) => job.id),
    ['ats:deploja:1'],
    'the ATS version wins the duplicate',
  );
  assert.equal(fresh.length, 4);
  assert.deepEqual(stats, {
    collected: 6,
    duplicates: 1,
    alreadySent: 1,
    excluded: 1,
    ineligible: 1,
    belowThreshold: 1,
    aiDropped: 0,
  });
});

test('ignoring the history brings back jobs already sent', () => {
  const { candidates, stats } = selectCandidates(collected, seen, true);
  assert.deepEqual(candidates.map((job) => job.id).sort(), ['ats:deploja:1', 'jobtech:5']);
  assert.equal(stats.alreadySent, 0);
});
