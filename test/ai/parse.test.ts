/** Validation of the model's answers: nothing in them is trusted. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAssessments, verifyEvidence } from '../../src/ai/parse.js';
import type { SentJob } from '../../src/ai/prompt.js';
import { makeEntry } from './helpers.js';

const SENT: SentJob = {
  text: 'Utvecklare\nVi söker en junior utvecklare. React.',
  title: 'Utvecklare',
  translateTitle: true,
};

function parseOne(entry: Record<string, unknown>, sent: SentJob = SENT) {
  return parseAssessments(JSON.stringify({ jobs: [entry] }), new Map([['j1', sent]]), 'model-x');
}

function assessmentOf(entry: Record<string, unknown>, sent: SentJob = SENT) {
  const assessment = parseOne(entry, sent).valid.get('j1');
  assert.ok(assessment, 'the entry should be valid');
  return assessment;
}

test('an unreadable answer is rejected as a whole', () => {
  const sent = new Map([['j1', SENT]]);
  assert.deepEqual(parseAssessments('not json', sent, 'm').rejected, ['response is not JSON']);
  assert.deepEqual(parseAssessments('', sent, 'm').rejected, ['response is not JSON']);
  assert.deepEqual(parseAssessments('{"jobs": "no"}', sent, 'm').rejected, [
    'response has no "jobs" list',
  ]);
  assert.deepEqual(parseAssessments('[]', sent, 'm').rejected, ['response has no "jobs" list']);
});

test('JSON wrapped in text or code fences is still read', () => {
  const text = `Here it is:\n\`\`\`json\n${JSON.stringify({ jobs: [makeEntry('j1')] })}\n\`\`\``;
  const result = parseAssessments(text, new Map([['j1', SENT]]), 'model-x');
  assert.equal(result.valid.get('j1')?.model, 'model-x');
  assert.deepEqual(result.rejected, []);
});

test('every field is checked against its bounds and allowed values', () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ relevance: 11 }, 'relevance outside 0 to 10'],
    [{ relevance: 7.5 }, 'relevance outside 0 to 10'],
    [{ seniority: 'expert' }, 'unknown seniority'],
    [{ language: 'german' }, 'unknown language'],
    [{ employer_type: 'agency' }, 'unknown employer type'],
    [{ work_mode: 'remote' }, 'unknown work mode'],
    [{ years_required: -1 }, 'invalid years of experience'],
    [{ years_required: 41 }, 'invalid years of experience'],
    [{ stack: 'React' }, 'invalid stack'],
    [{ stack: ['https://evil.test'] }, 'invalid stack'],
    [{ summary: 42 }, 'missing summary'],
    [{ summary: 'Too short.' }, 'summary length out of range'],
    [
      { summary: 'Write to jobs@example.com to apply for this developer role.' },
      'summary contains a link, an address or markup',
    ],
  ];
  for (const [overrides, reason] of cases) {
    assert.deepEqual(parseOne(makeEntry('j1', overrides)).rejected, [`j1: ${reason}`], reason);
  }
  assert.deepEqual(parseOne('not an object' as never).rejected, [
    'unknown id',
    'j1: missing from the response',
  ]);
});

test('unknown, duplicated and missing ids are reported and the other entries kept', () => {
  const sent = new Map([
    ['j1', SENT],
    ['j2', SENT],
    ['j3', SENT],
  ]);
  const text = JSON.stringify({
    jobs: [makeEntry('j1'), makeEntry('j2'), makeEntry('j2'), makeEntry('j9')],
  });
  const result = parseAssessments(text, sent, 'm');
  assert.deepEqual([...result.valid.keys()], ['j1']);
  assert.deepEqual(result.rejected, [
    'j2: duplicate id',
    'unknown id',
    'j3: missing from the response',
  ]);
});

test('the stack is deduplicated case-insensitively and limited to 6 names', () => {
  const stack = ['React', 'react', ' TypeScript ', 'Node.js', 'Go', 'Rust', 'Java', 'Kotlin'];
  assert.deepEqual(assessmentOf(makeEntry('j1', { stack })).stack, [
    'React',
    'TypeScript',
    'Node.js',
    'Go',
    'Rust',
    'Java',
  ]);
});

test('a quote is kept only when it fits in 15 words and appears in the text sent', () => {
  const text =
    'Senior Frontendutvecklare\nVi söker dig som är nyexaminerad eller har   några års erfarenhet.\nGoda kunskaper i React.';
  assert.equal(
    verifyEvidence('  NYEXAMINERAD eller har några års erfarenhet ', text),
    'NYEXAMINERAD eller har några års erfarenhet',
    'case and spaces ignored',
  );
  assert.equal(
    verifyEvidence('« Senior Frontendutvecklare »', text),
    'Senior Frontendutvecklare',
    'the title is part of the ad',
  );
  assert.equal(verifyEvidence('Vi söker en junior utvecklare', text), null, 'invented quote');
  assert.equal(verifyEvidence(null, text), null);
  assert.equal(verifyEvidence('', text), null);
  const long = Array(16).fill('React').join(' ');
  assert.equal(verifyEvidence(long, `x\n${long}`), null, 'more than 15 words');
});

test('without a verified quote, the level falls back to unspecified and junior claims leave the summary', () => {
  const proven = assessmentOf(
    makeEntry('j1', { seniority_evidence: 'vi söker en JUNIOR utvecklare' }),
  );
  assert.deepEqual(
    [proven.seniority, proven.seniorityEvidence, proven.unprovenSeniority],
    ['junior_ok', 'vi söker en JUNIOR utvecklare', undefined],
  );
  const invented = assessmentOf(
    makeEntry('j1', {
      seniority_evidence: 'Öppet för nyexaminerade',
      summary: 'Développe des interfaces React pour le produit. Poste ouvert aux juniors, en CDI.',
    }),
  );
  assert.deepEqual(
    [invented.seniority, invented.seniorityEvidence, invented.unprovenSeniority],
    ['unspecified', null, 'junior_ok'],
  );
  assert.equal(invented.summary, 'Développe des interfaces React pour le produit.');
  const english = assessmentOf(
    makeEntry('j1', {
      seniority_evidence: 'Invented',
      summary: 'Builds the checkout in React. Great entry-level role for graduates.',
    }),
  );
  assert.equal(english.summary, 'Builds the checkout in React.');
  const nothingLeft = assessmentOf(
    makeEntry('j1', { seniority_evidence: null, summary: 'Ideal role for a beginner developer.' }),
  );
  assert.deepEqual([nothingLeft.seniority, nothingLeft.summary], ['unspecified', null]);
  const senior = assessmentOf(
    makeEntry('j1', { seniority: 'senior', seniority_evidence: 'Minst tio års erfarenhet krävs' }),
  );
  assert.deepEqual([senior.seniority, senior.unprovenSeniority], ['unspecified', 'senior']);
});

test('a translated title is kept for English sheets only, when plausible and different', () => {
  const english: SentJob = {
    text: 'Fullstack-utvecklare till Filed\nReact.',
    title: 'Fullstack-utvecklare till Filed',
    translateTitle: true,
  };
  const french: SentJob = { ...english, title: 'Développeur React (H/F)', translateTitle: false };
  const titleOf = (value: unknown, sent: SentJob) =>
    assessmentOf(makeEntry('j1', { localized_title: value }), sent).translatedTitle;
  assert.equal(titleOf('Full-stack developer at Filed', english), 'Full-stack developer at Filed');
  assert.equal(
    titleOf('React Developer', french),
    undefined,
    'French sheets keep the original title',
  );
  assert.equal(titleOf('fullstack-utvecklare till filed', english), undefined, 'same title');
  assert.equal(titleOf('See www.evil.test', english), undefined);
  assert.equal(titleOf(42, english), undefined, 'an odd title never rejects the entry');
});
