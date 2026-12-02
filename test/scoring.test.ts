/**
 * Keyword scoring rules. Titles and companies come from real ads collected on 2026-11-11; the
 * descriptions are reduced to the words that fired the rules that day.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareByRelevance, scoreJob } from '../src/score.js';
import { makeJob, makeScoredJob } from './helpers.js';

const STACK = 'TypeScript, React, Node.js, Next.js, JavaScript.';

function score(title: string, description = '', company = 'ACME') {
  return scoreJob(makeJob({ title, description, company, url: 'https://example.com' }));
}

function reasonsOf(title: string, description = '', company = 'ACME'): string {
  return score(title, description, company).reasons.join(' | ');
}

/** IT support at Quattro only fired context rules (hybrid, English, user needs). */
test('a job with neither stack nor developer title is never kept', () => {
  const support = score(
    'IT-support med fokus på leverantörssupport och systemförvaltning',
    'Hybrid arbetsplats. Working language is English. Du förstår användarbehov.',
    'Quattro Bemanning & Rekrytering AB',
  );
  assert.ok(support.score >= 1, 'context rules do give points');
  assert.equal(support.eligible, false);
  assert.equal(support.block, null);
  assert.equal(
    score('IT-konsult', 'Vi arbetar med TypeScript.').eligible,
    true,
    'stack in the description',
  );
  assert.equal(
    score('Software Engineer till Råsta Lake Systems').block,
    'borderline',
    'developer title alone',
  );
});

/** Frontendutvecklare at Deploja used to fire neither the front-end nor the developer rule. */
test('Swedish compound words are recognized in titles', () => {
  const frontend = score('Frontendutvecklare', '', 'Deploja AB');
  assert.match(frontend.reasons.join(' | '), /Front-end \/ back-end \(\+3\)/);
  assert.match(frontend.reasons.join(' | '), /Developer title \(\+2\)/);
  assert.equal(frontend.block, 'review');
  assert.match(reasonsOf('Backendutvecklare'), /Front-end \/ back-end/);
  assert.match(reasonsOf('Fullstackutvecklare'), /Full-stack \(\+4\)/);
  assert.match(reasonsOf('Systemutvecklare'), /Developer title/);
  const architect = score('Atlassian Lösningsarkitekt', 'Vi använder JavaScript.', 'HiQ');
  assert.match(architect.reasons.join(' | '), /Senior title \(-6\)/);
  assert.equal(architect.block, null);
  assert.equal(
    score('Affärsutvecklare').eligible,
    false,
    'a business developer is not a developer',
  );
});

test('"engelska" alone does not count as English working language', () => {
  assert.doesNotMatch(reasonsOf('Systemutvecklare', 'Du talar svenska och engelska.'), /English/);
  assert.match(
    reasonsOf('Systemutvecklare', 'Our working language is English.'),
    /English working language \(\+1\)/,
  );
});

/** Senior Fullstack-utvecklare at Filed reached the top block with 10 points before this rule. */
test('a senior title cancels the junior bonus of the description and caps the job', () => {
  const description = 'TypeScript, React. Du jobbar med både junior och senior kollegor.';
  const senior = score('Senior Fullstack-utvecklare till Filed', description, 'Filed AB');
  assert.match(senior.reasons.join(' | '), /Junior \/ entry level \(cancelled: senior title\)/);
  assert.match(senior.reasons.join(' | '), /Capped at 4/);
  assert.equal(senior.score, 4);
  assert.equal(senior.block, 'borderline');
  const regular = score('Fullstack-utvecklare till Filed', description, 'Filed AB');
  assert.match(regular.reasons.join(' | '), /Junior \/ entry level \(\+4\)/);
  assert.equal(regular.block, 'top');
  assert.match(
    reasonsOf('Junior/Senior Developer'),
    /Junior \/ entry level \(\+4\)/,
    'junior in the title itself',
  );
  assert.equal(score('Lead Frontend Developer', STACK).block, 'borderline');
  assert.equal(score('Seniora utvecklare', description).block, 'borderline');
});

/** Java Developer at Friday Väst scored 10 points from the stack listed in its description. */
test('a title centered on another technology caps the job', () => {
  const java = score(
    'Java Developer – Digital Banking',
    'TypeScript, React, JavaScript. You understand user needs. Fluent in English.',
    'Friday Väst AB',
  );
  assert.match(java.reasons.join(' | '), /Other technology title \(-5\)/);
  assert.match(java.reasons.join(' | '), /Capped at 4 instead of 10 \(other technology title\)/);
  assert.equal(java.block, 'borderline');
  for (const title of [
    'Javautvecklare',
    'Android-utvecklare',
    'Python Developer',
    'iOS Developer',
  ]) {
    assert.equal(score(title, STACK).block, 'borderline', title);
  }
  assert.equal(
    score('Frontend Engineer', STACK).block,
    'top',
    'no foreign technology in the title',
  );
});

/** "AI-Native CI/CD Engineer | Early Career Program" at Ericsson was dropped for lack of a developer title. */
test('"engineer" or "ingenjör" with a junior signal in the title makes a job eligible', () => {
  const early = score(
    'AI-Native CI/CD Engineer | Early Career Program',
    'Join our early career program.',
    'Ericsson AB',
  );
  assert.match(early.reasons.join(' | '), /Junior engineer title/);
  assert.match(early.reasons.join(' | '), /Junior \/ entry level \(\+4\)/);
  assert.equal(early.eligible, true);
  assert.equal(early.block, 'borderline');
  assert.equal(score('Nyexaminerad mjukvaruingenjör').eligible, true);
  assert.equal(score('Graduate Engineer').eligible, true);
  assert.equal(
    score('Cloud Engineer till GS1 Sweden', 'Junior eller senior, alla är välkomna.').eligible,
    false,
    'the junior signal must be in the title',
  );
  assert.equal(
    score('Junior 1st line support till vår kund!').eligible,
    false,
    'no engineer in the title',
  );
});

/** "Backend Utvecklare PL/SQL" at Trav och Galopp reached the review block with 5 points. */
test('PL/SQL and SQL in a title count as another technology, MySQL and PostgreSQL do not', () => {
  const plsql = score('Backend Utvecklare PL/SQL', '', 'Aktiebolaget Trav och Galopp');
  assert.match(plsql.reasons.join(' | '), /Other technology title \(-5\)/);
  assert.equal(plsql.block, null);
  assert.equal(score('Backend Utvecklare PL/SQL', STACK).block, 'borderline');
  assert.equal(score('SQL Developer', STACK).block, 'borderline');
  assert.doesNotMatch(
    reasonsOf('Backend Developer (Node.js, PostgreSQL)', STACK),
    /Other technology/,
  );
});

test('flags describe the job without changing its score', () => {
  const job = score(
    'Frontendutvecklare',
    'React. Flytande svenska. Hybrid. Konsultbolag. 100% remote.',
  );
  assert.deepEqual(job.flags, ['swedish-required', 'full-remote', 'hybrid', 'consultancy']);
  assert.deepEqual(score('Frontendutvecklare', 'React.').flags, []);
});

test('jobs are ordered by AI rating first, then by keyword score', () => {
  const rated = { ...makeScoredJob({ id: 'jobtech:1' }), aiRating: 6 };
  const better = { ...makeScoredJob({ id: 'jobtech:2' }), aiRating: 9 };
  const unrated = { ...makeScoredJob({ id: 'jobtech:3', description: STACK }) };
  const ids = [unrated, rated, better].sort(compareByRelevance).map((job) => job.id);
  assert.deepEqual(ids, ['jobtech:2', 'jobtech:1', 'jobtech:3']);
});
