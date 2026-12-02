/**
 * Commitments made to France Travail, enforced by code: no job reaches an AI model, and fewer
 * than 20 calls a day. Two independent locks guard the AI: the job's flag and its source's policy.
 */
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { searchConfig } from '../config/search.js';
import {
  assertLlmAllowed,
  isLlmAllowed,
  LlmForbiddenError,
  partitionForLlm,
} from '../src/ai/guard.js';
import { sourcePolicies } from '../src/policy.js';
import {
  franceTravail,
  FranceTravailSource,
  toJob as ftToJob,
} from '../src/sources/franceTravail.js';
import { makeJob } from './helpers.js';

const CREDENTIALS = ['FRANCE_TRAVAIL_CLIENT_ID', 'FRANCE_TRAVAIL_CLIENT_SECRET'] as const;

afterEach(() => {
  mock.restoreAll();
  for (const key of CREDENTIALS) delete process.env[key];
});

test('the France Travail source produces jobs forbidden to the AI', () => {
  assert.equal(sourcePolicies['france-travail'].llmAllowed, false);
  assert.equal(ftToJob({ id: '123ABC', intitule: 'Développeur' }).llmAllowed, false);
});

test('a France Travail job cannot reach the AI stage', () => {
  const ft = ftToJob({ id: '123ABC', intitule: 'Développeur' });
  const other = makeJob();
  assert.throws(() => assertLlmAllowed([other, ft]), LlmForbiddenError);
  assert.deepEqual(partitionForLlm([other, ft]), { eligible: [other], fallback: [ft] });
});

test('a France Travail job is still refused when its flag is forced to true', () => {
  const forged = { ...ftToJob({ id: '123ABC' }), llmAllowed: true };
  assert.equal(isLlmAllowed(forged), false);
  assert.throws(() => assertLlmAllowed([forged]), LlmForbiddenError);
  assert.deepEqual(partitionForLlm([forged]).eligible, []);
});

test('a job of another source flagged llmAllowed: false is refused too', () => {
  assert.throws(() => assertLlmAllowed([makeJob({ llmAllowed: false })]), LlmForbiddenError);
  assert.doesNotThrow(() => assertLlmAllowed([makeJob()]));
});

test('disabled France Travail is pending access and makes no network call', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response('{}'));
  assert.equal(searchConfig.franceTravail.enabled, false, 'the source must be disabled by default');
  assert.equal(franceTravail.skip()?.kind, 'pending-access');
  await assert.rejects(franceTravail.fetchJobs({ lookbackDays: 3 }), /disabled/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

/** The configuration asks for 50 calls: the hard cap of 9 per run, token included, still applies. */
test('enabled France Travail never makes more than 9 calls per run, token included', async () => {
  process.env.FRANCE_TRAVAIL_CLIENT_ID = 'test';
  process.env.FRANCE_TRAVAIL_CLIENT_SECRET = 'test';
  const page = JSON.stringify({
    resultats: Array.from({ length: 150 }, (_, i) => ({ id: `o${i}` })),
  });
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string) =>
    String(url).includes('access_token')
      ? new Response(JSON.stringify({ access_token: 't' }))
      : new Response(page, { headers: { 'content-range': 'offres 0-149/99999' } }),
  );
  mock.method(console, 'warn', () => {});
  const source = new FranceTravailSource({
    ...searchConfig.franceTravail,
    enabled: true,
    maxCallsPerRun: 50,
  });
  await source.fetchJobs({ lookbackDays: 3 });
  assert.equal(fetchMock.mock.callCount(), 9);
  assert.deepEqual(source.apiCalls(), { used: 9, max: 9 });
});

test('France Travail search parameters use the API names and the closest publication window', async () => {
  process.env.FRANCE_TRAVAIL_CLIENT_ID = 'test';
  process.env.FRANCE_TRAVAIL_CLIENT_SECRET = 'test';
  const urls: string[] = [];
  mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(String(url));
    return String(url).includes('access_token')
      ? new Response(JSON.stringify({ access_token: 't' }))
      : new Response(null, { status: 204 });
  });
  const source = new FranceTravailSource({
    ...searchConfig.franceTravail,
    enabled: true,
    queries: [{ motsCles: 'react' }],
  });
  assert.deepEqual(await source.fetchJobs({ lookbackDays: 5 }), []);
  const search = new URL(urls[1]!).searchParams;
  assert.deepEqual(
    [
      search.get('motsCles'),
      search.get('departement'),
      search.get('publieeDepuis'),
      search.get('typeContrat'),
    ],
    ['react', '33', '7', 'CDI'],
  );
});
