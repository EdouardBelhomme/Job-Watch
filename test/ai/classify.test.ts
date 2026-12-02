/** Classification of AI-rated jobs: thresholds, caps and keyword safeguards. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAssessment } from '../../src/ai/classify.js';
import type { AiAssessment } from '../../src/types.js';
import { makeAssessment, makeScoredJob } from '../helpers.js';

test('the AI rating decides the block: 8 and more, 5 to 7, 3 to 4, then not sent', () => {
  const blocks = [10, 8, 7, 5, 4, 3, 2, 0].map(
    (relevance) => applyAssessment(makeScoredJob(), makeAssessment({ relevance })).block,
  );
  assert.deepEqual(blocks, [
    'top',
    'top',
    'review',
    'review',
    'borderline',
    'borderline',
    null,
    null,
  ]);
});

test('without an assessment, the job keeps its keyword block', () => {
  const job = makeScoredJob();
  assert.equal(applyAssessment(job, undefined), job);
});

/** Real cases of 2026-11-12: "Java Developer – Digital Banking" (Swedish required), Råsta Lake Systems (senior). */
test('the rating is capped at 4 for fluent Swedish, a senior role or 3 years of experience or more', () => {
  const apply = (overrides: Partial<AiAssessment>) =>
    applyAssessment(
      makeScoredJob(),
      makeAssessment({ relevance: 7, employerType: 'consultancy', ...overrides }),
    );
  assert.deepEqual(
    [apply({}).aiRating, apply({}).block, apply({}).aiCapReasons],
    [7, 'review', undefined],
  );
  assert.deepEqual(
    [
      apply({ language: 'swedish_required' }).aiRating,
      apply({ language: 'swedish_required' }).aiCapReasons,
    ],
    [4, ['swedish-required']],
  );
  assert.deepEqual(
    [apply({ seniority: 'senior' }).aiRating, apply({ seniority: 'senior' }).block],
    [4, 'borderline'],
  );
  assert.deepEqual(
    [apply({ yearsRequired: 3 }).aiRating, apply({ yearsRequired: 3 }).aiCapReasons],
    [4, ['years-required']],
  );
  assert.equal(apply({ yearsRequired: 2 }).aiRating, 7, '2 years: no cap');
  assert.deepEqual(
    apply({ seniority: 'senior', language: 'swedish_required', yearsRequired: 10 }).aiCapReasons,
    ['swedish-required', 'senior', 'years-required'],
  );
  const low = apply({ relevance: 3, seniority: 'senior' });
  assert.deepEqual(
    [low.aiRating, low.aiCapReasons, low.ai?.relevance],
    [3, undefined, 3],
    'a rating under the cap is neither raised nor annotated',
  );
});

test('a senior level claimed without proof does not cap the rating', () => {
  const unproven = makeAssessment({
    relevance: 7,
    seniority: 'unspecified',
    unprovenSeniority: 'senior',
  });
  assert.equal(applyAssessment(makeScoredJob(), unproven).aiRating, 7);
});

test('a job seen as senior or requiring Swedish by keywords never reaches the top block', () => {
  const base = makeAssessment({ relevance: 9 });
  assert.equal(applyAssessment(makeScoredJob(), base).block, 'top');
  const seniorTitle = applyAssessment(makeScoredJob({ title: 'Senior Frontendutvecklare' }), base);
  assert.deepEqual(
    [seniorTitle.block, seniorTitle.aiRating, seniorTitle.topExclusions],
    ['review', 9, ['senior']],
  );
  const swedish = applyAssessment(
    makeScoredJob({ description: 'React. Flytande svenska krävs.' }),
    base,
  );
  assert.deepEqual(swedish.topExclusions, ['swedish-required']);
  assert.equal(
    applyAssessment(
      makeScoredJob({ title: 'Senior Frontendutvecklare' }),
      makeAssessment({ relevance: 6 }),
    ).topExclusions,
    undefined,
  );
});
