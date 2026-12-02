/** Ad links: real application links seen in JobTech ads on 2026-11-11. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanUrl, isAdPage, pickAdUrl } from '../src/lib/url.js';
import { toJob as jobtechToJob } from '../src/sources/jobtech.js';

const FILED = 'https://careers.filed.com/jobs/8225314-fullstack-developer-python-react';
const PLATSBANKEN = 'https://arbetsformedlingen.se/platsbanken/annonser/31718709';

test('links point to the ad, without form suffix or tracking parameters', () => {
  assert.equal(
    cleanUrl(
      'https://career.deploja.se/jobs/8703854-frontendutvecklare/applications/new?promotion=2291277-arbetsformedlingen',
    ),
    'https://career.deploja.se/jobs/8703854-frontendutvecklare',
  );
  assert.equal(
    cleanUrl(
      'https://needo.se/lediga-jobb/3313-software-engineer-till-rasta-lake-systems/?pnty_src=platsbanken',
    ),
    'https://needo.se/lediga-jobb/3313-software-engineer-till-rasta-lake-systems/',
  );
  assert.equal(
    cleanUrl('https://isgnordic.weselect.com/p/73142-projektledare?utm_source=ams#apply-form'),
    'https://isgnordic.weselect.com/p/73142-projektledare',
  );
  assert.equal(cleanUrl('not a url'), 'not a url');
});

test('query parameters that identify the ad are kept in their original form', () => {
  assert.equal(
    cleanUrl(
      'https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483&utm_medium=talentech_publishing&utm_source=jobtip',
    ),
    'https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483',
  );
  assert.equal(
    cleanUrl('https://tng.zerolime.se/ams/?f9542afd-e9cd-435d-8063-eea383202dc7&utm_source=AMS'),
    'https://tng.zerolime.se/ams/?f9542afd-e9cd-435d-8063-eea383202dc7',
  );
});

test('application forms and job lists are not ad pages', () => {
  const notAds = [
    'https://recruit.agile.nu/apply/jp-4e3b814ae3b7b1fd?source=platsbanken',
    'https://pnty-apply.ponty-system.se/quest?id=8690&pnty_src=platsbanken',
    'https://su.varbi.com/se/what:job/jobID:987582/type:job/where:125/apply:1',
    'https://apply.recman.page/job_post.php?id=492860&apply_only&sub_id=1227&path=ams',
    'https://www.adecco.com/sv-se/ansok?zlid=bed08cdf',
    'https://leovegasgroup.com/careers/open-positions/',
  ];
  for (const url of notAds) assert.equal(isAdPage(url), false, url);
  assert.equal(isAdPage('https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483'), true);
  assert.equal(isAdPage('https://ericsson-ab.contactrh.com/jobs/9669/44569213'), true);
});

test('an application link that is not an ad gives way to the page of the source', () => {
  assert.equal(
    pickAdUrl('https://recruit.agile.nu/apply/jp-4e3b814ae3b7b1fd?source=platsbanken', PLATSBANKEN),
    PLATSBANKEN,
  );
  assert.equal(pickAdUrl(null, PLATSBANKEN), PLATSBANKEN);
  assert.equal(pickAdUrl(`${FILED}/applications/new?promotion=1`, PLATSBANKEN), FILED);
});

test('the JobTech source keeps the Platsbanken page when the application link is a form', () => {
  const hit = { id: '31718709', headline: 'Utvecklare', webpage_url: PLATSBANKEN };
  const form = 'https://su.varbi.com/se/what:job/jobID:987582/type:job/where:125/apply:1';
  assert.equal(jobtechToJob({ ...hit, application_details: { url: form } }).url, PLATSBANKEN);
  const ad = 'https://jobb.xamera.se/jobs/8683808-junior-utvecklare-inom-6g-simulering';
  const withSuffix = `${ad}/applications/new?promotion=2291593-arbetsformedlingen`;
  assert.equal(jobtechToJob({ ...hit, application_details: { url: withSuffix } }).url, ad);
});
