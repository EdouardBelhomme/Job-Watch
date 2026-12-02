/** Sources: JobTech paging, JobAd Links aliases, ATS location and date filters, with mocked HTTP. */
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { searchConfig } from '../config/search.js';
import { matchArea } from '../src/sources/ats/area.js';
import { AtsSource } from '../src/sources/ats/index.js';
import { JobtechSource } from '../src/sources/jobtech.js';
import { JobtechLinksSource, toJob as linksToJob } from '../src/sources/jobtechLinks.js';

const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => mock.restoreAll());

function mockFetch(respond: (url: string) => Response): string[] {
  const urls: string[] = [];
  mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(String(url));
    return respond(String(url));
  });
  return urls;
}

test('JobTech reads every page of its search, with the configured filters', async () => {
  const hits = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: String(from + i), headline: 'Utvecklare' }));
  const urls = mockFetch((url) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    return Response.json({
      total: { value: 150 },
      hits: offset === 0 ? hits(0, 100) : hits(100, 50),
    });
  });
  const jobs = await new JobtechSource().fetchJobs({ lookbackDays: 3 });
  assert.equal(jobs.length, 150);
  assert.equal(urls.length, 2);
  const params = new URL(urls[0]!).searchParams;
  assert.deepEqual(
    [
      params.get('published-after'),
      params.get('region'),
      params.get('occupation-field'),
      params.get('limit'),
    ],
    ['4320', '01', 'apaJ_2ja_LuF', '100'],
  );
  assert.equal(new URL(urls[1]!).searchParams.get('offset'), '100');
});

test('JobAd Links excludes Platsbanken server-side and drops ads without a link', async () => {
  const urls = mockFetch(() =>
    Response.json({
      total: { value: 2 },
      hits: [
        {
          id: 'a',
          headline: 'Developer',
          source_links: [{ label: 'thehub.io', url: 'https://thehub.io/jobs/1' }],
        },
        { id: 'b', headline: 'No link', source_links: [] },
      ],
    }),
  );
  const jobs = await new JobtechLinksSource().fetchJobs({ lookbackDays: 3 });
  assert.deepEqual(
    jobs.map((job) => job.id),
    ['jobtech-links:a'],
  );
  assert.equal(new URL(urls[0]!).searchParams.get('exclude_source'), 'arbetsformedlingen.se');
});

test('a JobAd Links ad also on Platsbanken carries the JobSearch alias and shows the place in the region', () => {
  const hit = {
    id: 'abc',
    headline: 'Developer',
    brief: 'excerpt',
    employer: { name: 'ACME' },
    workplace_addresses: [
      { municipality: 'Lund', region: 'Skåne län', region_concept_id: 'CaRE_1nn_cSU' },
      { municipality: 'Solna', region: 'Stockholms län', region_concept_id: 'CifL_Rzy_Mku' },
    ],
    publication_date: '2026-11-10T00:00:00',
    source_links: [
      {
        label: 'arbetsformedlingen.se',
        url: 'https://arbetsformedlingen.se/platsbanken/annonser/31713166',
      },
      { label: 'thehub.io', url: 'https://thehub.io/jobs/1' },
    ],
  };
  const job = linksToJob(hit);
  assert.deepEqual(job?.alsoKnownAs, ['jobtech:31713166']);
  assert.equal(
    job?.url,
    'https://thehub.io/jobs/1',
    'the original site rather than the Platsbanken copy',
  );
  assert.equal(job?.location, 'Solna');
  assert.deepEqual(linksToJob({ ...hit, source_links: [hit.source_links[1]!] })?.alsoKnownAs, []);
  assert.equal(linksToJob({ ...hit, source_links: [] }), null);
});

test('ATS postings are matched against the areas of their company, on whole words', () => {
  assert.deepEqual(matchArea(['Paris', 'Mérignac, Nouvelle-Aquitaine'], ['bordeaux']), {
    area: 'bordeaux',
    location: 'Mérignac, Nouvelle-Aquitaine',
  });
  assert.equal(matchArea(['Täby'], ['stockholm'])?.area, 'stockholm');
  assert.equal(matchArea(['Stockholm'], ['bordeaux']), null, 'area not requested for this company');
  assert.equal(matchArea(['Paris', 'Remote - France'], ['bordeaux', 'stockholm']), null);
  assert.equal(matchArea(['Kistamässan'], ['stockholm']), null, 'whole words only');
  assert.equal(matchArea([], ['bordeaux']), null);
});

/** A Teamtailor feed with a recent, an old, an undated and an out-of-area posting, and a broken board. */
test('the ATS source keeps recent postings in the area and isolates a broken career site', async () => {
  const item = (id: string, daysAgo: number | null, city: string) => ({
    id,
    title: `Developer ${id}`,
    url: `https://career.example.se/jobs/${id}`,
    ...(daysAgo === null
      ? {}
      : { date_published: new Date(Date.now() - daysAgo * DAY_MS).toISOString() }),
    content_html: '<p>React &amp; TypeScript</p>',
    _jobposting: {
      employmentType: 'FULL_TIME',
      jobLocation: [{ address: { addressLocality: city } }],
    },
  });
  mockFetch((url) =>
    url.startsWith('https://career.example.se/')
      ? Response.json({
          items: [
            item('1', 1, 'Solna'),
            item('2', 30, 'Stockholm'),
            item('3', null, 'Stockholm'),
            item('4', 1, 'Paris'),
          ],
        })
      : new Response('unknown board', { status: 404 }),
  );
  const source = new AtsSource(
    [
      { name: 'Example', ats: 'teamtailor', site: 'career.example.se', areas: ['stockholm'] },
      { name: 'Broken', ats: 'greenhouse', site: 'broken', areas: ['stockholm'] },
    ],
    searchConfig.ats,
  );
  const jobs = await source.fetchJobs({ lookbackDays: 3 });
  assert.deepEqual(jobs.map((job) => job.id).sort(), [
    'ats:teamtailor:career.example.se:1',
    'ats:teamtailor:career.example.se:3',
  ]);
  const recent = jobs.find((job) => job.sourceId.endsWith(':1'))!;
  assert.deepEqual(
    [recent.area, recent.location, recent.description, recent.contractType],
    ['stockholm', 'Solna', 'React & TypeScript', 'FULL_TIME'],
  );
  assert.equal(source.warnings().length, 1);
  assert.match(source.warnings()[0]!, /^Broken \(greenhouse\): HTTP 404/);
});

test('the ATS source fails when every company fails, and is skipped without companies', async () => {
  mockFetch(() => new Response('down', { status: 404 }));
  const source = new AtsSource(
    [{ name: 'Broken', ats: 'lever', site: 'broken', areas: ['bordeaux'] }],
    searchConfig.ats,
  );
  await assert.rejects(source.fetchJobs({ lookbackDays: 3 }), /HTTP 404/);
  assert.equal(new AtsSource([], searchConfig.ats).skip()?.kind, 'not-configured');
});
