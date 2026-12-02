/** Cross-source deduplication, with real cases met on 2026-11-11 (Filed, I-Ray). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFingerprint, dedupeJobs } from '../src/dedupe.js';
import { toCanonicalUrl } from '../src/lib/url.js';
import { makeJob, makeScoredJob } from './helpers.js';

const FILED = 'https://careers.filed.com/jobs/8225314-fullstack-developer-python-react';

test('the fingerprint normalizes company, title and city', () => {
  assert.equal(computeFingerprint(makeJob()), 'deploja|frontendutvecklare|stockholm');
  assert.equal(
    computeFingerprint(
      makeJob({
        company: 'Sopra Steria SAS',
        title: 'Développeur Full-Stack (H/F)',
        location: 'Mérignac, Nouvelle-Aquitaine, France',
        area: 'bordeaux',
      }),
    ),
    computeFingerprint(
      makeJob({
        company: 'SOPRA STERIA',
        title: 'Développeur full stack F/H',
        location: 'Mérignac',
        area: 'bordeaux',
      }),
    ),
  );
  assert.equal(
    computeFingerprint(makeJob({ company: 'Nordea Bank Abp, filial i Sverige' }))?.split('|')[0],
    'nordea bank',
  );
  assert.equal(
    computeFingerprint(makeJob({ company: 'I-Ray IT Solutions AB' }))?.split('|')[0],
    'i ray it solutions',
  );
  assert.notEqual(
    computeFingerprint(makeJob({ location: 'Solna' })),
    computeFingerprint(makeJob({ location: 'Stockholm' })),
  );
  assert.equal(computeFingerprint(makeJob({ company: null })), null);
});

test('the same job on two platforms comes out once, with the link of the ATS', () => {
  const fromJobtech = makeJob({ description: 'x'.repeat(5000) });
  const fromAts = makeJob({
    id: 'ats:greenhouse:deploja:9',
    source: 'ats',
    sourceId: 'greenhouse:deploja:9',
    company: 'Deploja',
    location: 'Stockholm, Sweden',
    url: 'https://deploja.se/jobs/9',
  });
  const other = makeJob({ id: 'jobtech:2', title: 'Backendutvecklare' });
  const { jobs, duplicates } = dedupeJobs([fromJobtech, fromAts, other]);
  assert.equal(duplicates, 1);
  assert.equal(jobs.length, 2);
  const merged = jobs.find((job) => job.title === 'Frontendutvecklare')!;
  assert.equal(merged.url, 'https://deploja.se/jobs/9');
  assert.deepEqual(merged.alsoKnownAs, ['jobtech:1']);
});

test('ids and aliases merge jobs, a missing company never does, and the longest description wins', () => {
  const full = makeJob({ id: 'jobtech:31713166' });
  const link = makeJob({
    id: 'jobtech-links:abc',
    source: 'jobtech-links',
    title: 'Another title',
    alsoKnownAs: ['jobtech:31713166'],
    description: 'excerpt',
  });
  assert.deepEqual(
    dedupeJobs([link, full]).jobs.map((job) => job.id),
    ['jobtech:31713166'],
  );
  const anonymous = [
    makeJob({ company: null }),
    makeJob({ id: 'ats:x', source: 'ats', company: null }),
  ];
  assert.equal(dedupeJobs(anonymous).jobs.length, 2);
  const twins = dedupeJobs([
    makeJob({ id: 'jobtech:a', description: 'short' }),
    makeJob({ id: 'jobtech:b', description: 'a much longer description' }),
  ]);
  assert.deepEqual(
    twins.jobs.map((job) => job.id),
    ['jobtech:b'],
  );
});

/** "Fullstack-utvecklare till Filed" and its "Senior" twin: two Platsbanken ads, one careers.filed.com link. */
test('two jobs pointing to the same ad page are one job', () => {
  const regular = makeJob({
    id: 'jobtech:31716477',
    title: 'Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: FILED,
    description: 'x'.repeat(4311),
  });
  const senior = makeJob({
    id: 'jobtech:31716456',
    title: 'Senior Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: `${FILED}/applications/new?promotion=2291000-arbetsformedlingen`,
    description: 'x'.repeat(4749),
  });
  const other = makeJob({
    id: 'jobtech:3',
    title: 'Backendutvecklare',
    company: 'Filed AB',
    url: 'https://careers.filed.com/jobs/8225999-backend',
  });
  const { jobs, duplicates } = dedupeJobs([regular, senior, other]);
  assert.equal(duplicates, 1);
  assert.deepEqual(jobs.map((job) => job.id).sort(), ['jobtech:3', 'jobtech:31716456']);
  assert.deepEqual(jobs.find((job) => job.id === 'jobtech:31716456')?.alsoKnownAs, [
    'jobtech:31716477',
  ]);
  assert.equal(
    toCanonicalUrl(
      `https://www.careers.filed.com/jobs/8225314-fullstack-developer-python-react/?utm_source=x#apply`,
    ),
    toCanonicalUrl(FILED),
  );
});

test('a shared job list or form does not identify an ad and never merges jobs', () => {
  const listing = 'https://leovegasgroup.com/careers/open-positions/';
  const jobs = [
    makeJob({ id: 'jobtech:10', title: 'A', url: listing }),
    makeJob({ id: 'jobtech:11', title: 'B', url: listing }),
  ];
  assert.equal(dedupeJobs(jobs).jobs.length, 2);
});

/** At Filed, the "Senior" version had the longest description but was capped at 4. */
test('on the same link, the best-scored job is kept and the other title is remembered', () => {
  const stack = 'TypeScript, React. ';
  const regular = makeScoredJob({
    id: 'jobtech:31716477',
    title: 'Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: FILED,
    description: stack,
  });
  const senior = makeScoredJob({
    id: 'jobtech:31716456',
    title: 'Senior Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: FILED,
    description: stack + 'x'.repeat(500),
  });
  assert.ok(regular.score > senior.score && senior.description.length > regular.description.length);
  for (const input of [
    [regular, senior],
    [senior, regular],
  ]) {
    const { jobs, duplicates } = dedupeJobs(input, (job) => job.score);
    assert.equal(duplicates, 1);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]!.id, 'jobtech:31716477');
    assert.equal(jobs[0]!.block, 'top');
    assert.deepEqual(jobs[0]!.alsoKnownAs, ['jobtech:31716456']);
    assert.deepEqual(jobs[0]!.otherTitles, ['Senior Fullstack-utvecklare till Filed']);
  }
});

/** At I-Ray, the JobAd Links excerpt (743 characters) scored higher than the full ad. */
test('outside the same link, the score does not break ties and an identical title is not repeated', () => {
  const full = makeScoredJob({
    id: 'jobtech:31703303',
    title: 'Systemutvecklare',
    company: 'I-Ray IT Solutions AB',
    description: `Senior. 10 års erfarenhet. ${'x'.repeat(5000)}`,
  });
  const brief = makeScoredJob({
    id: 'jobtech-links:05d8',
    source: 'jobtech-links',
    title: 'Systemutvecklare (m/f/d)',
    company: 'I-Ray IT Solutions',
    description: 'React.',
  });
  assert.ok(brief.score > full.score);
  const { jobs } = dedupeJobs([brief, full], (job) => job.score);
  assert.deepEqual(
    jobs.map((job) => job.id),
    ['jobtech:31703303'],
  );
  assert.equal(jobs[0]!.otherTitles, undefined);
});
