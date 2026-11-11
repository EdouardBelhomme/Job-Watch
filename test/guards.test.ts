import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { searchConfig } from '../config/search.js';
import { assertLlmAllowed, isLlmAllowed, LlmForbiddenError, partitionForLlm } from '../src/llm.js';
import { sourcePolicies } from '../src/policy.js';
import { matchArea } from '../src/sources/ats.js';
import { franceTravail, toJob as ftToJob } from '../src/sources/franceTravail.js';
import { toJob as linksToJob } from '../src/sources/jobtechLinks.js';
import type { Job } from '../src/types.js';

const job = (overrides: Partial<Job>): Job => ({
  id: 'jobtech:1',
  source: 'jobtech',
  sourceId: '1',
  area: 'stockholm',
  title: 'Developer',
  company: null,
  location: 'Stockholm',
  description: '',
  url: 'https://example.com',
  publishedAt: null,
  contractType: null,
  experience: null,
  salary: null,
  llmAllowed: true,
  ...overrides,
});

afterEach(() => {
  mock.restoreAll();
  searchConfig.franceTravail.enabled = false;
});

test('la source France Travail produit des offres interdites à l’IA', () => {
  assert.equal(sourcePolicies['france-travail'].llmAllowed, false);
  assert.equal(ftToJob({ id: '123ABC', intitule: 'Développeur' }).llmAllowed, false);
});

test('une offre France Travail ne peut pas atteindre le module LLM', () => {
  const ft = ftToJob({ id: '123ABC', intitule: 'Développeur' });
  const other = job({});

  assert.throws(() => assertLlmAllowed([other, ft]), LlmForbiddenError);
  assert.deepEqual(partitionForLlm([other, ft]), { eligible: [other], fallback: [ft] });
});

test('même avec llmAllowed forcé à true, une offre France Travail reste refusée', () => {
  const forged = { ...ftToJob({ id: '123ABC' }), llmAllowed: true };

  assert.equal(isLlmAllowed(forged), false);
  assert.throws(() => assertLlmAllowed([forged]), LlmForbiddenError);
  assert.deepEqual(partitionForLlm([forged]).eligible, []);
});

test('une offre d’une autre source marquée llmAllowed: false est refusée aussi', () => {
  assert.throws(() => assertLlmAllowed([job({ llmAllowed: false })]), LlmForbiddenError);
  assert.doesNotThrow(() => assertLlmAllowed([job({})]));
});

test('France Travail désactivée : en attente d’accès, aucun appel réseau', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response('{}'));

  assert.equal(searchConfig.franceTravail.enabled, false, 'la source doit être désactivée par défaut');
  assert.equal(franceTravail.skip?.()?.kind, 'pending-access');
  await assert.rejects(franceTravail.fetchJobs({ lookbackDays: 3 }));
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('France Travail activée : jamais plus de 9 appels par exécution, jeton compris', async () => {
  searchConfig.franceTravail.enabled = true;
  process.env.FRANCE_TRAVAIL_CLIENT_ID = 'test';
  process.env.FRANCE_TRAVAIL_CLIENT_SECRET = 'test';
  const page = JSON.stringify({ resultats: Array.from({ length: 150 }, (_, i) => ({ id: `o${i}` })) });
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string) =>
    String(url).includes('access_token')
      ? new Response(JSON.stringify({ access_token: 't' }))
      : new Response(page, { headers: { 'content-range': 'offres 0-149/99999' } }),
  );
  mock.method(console, 'warn', () => {});

  await franceTravail.fetchJobs({ lookbackDays: 3 });
  delete process.env.FRANCE_TRAVAIL_CLIENT_ID;
  delete process.env.FRANCE_TRAVAIL_CLIENT_SECRET;

  assert.equal(fetchMock.mock.callCount(), 9);
  assert.deepEqual(franceTravail.apiCalls?.(), { used: 9, max: 9 });
});

test('ATS : filtre par lieu', () => {
  assert.deepEqual(matchArea(['Paris', 'Mérignac, Nouvelle-Aquitaine'], ['bordeaux']), {
    area: 'bordeaux',
    location: 'Mérignac, Nouvelle-Aquitaine',
  });
  assert.equal(matchArea(['Täby'], ['stockholm'])?.area, 'stockholm');
  assert.equal(matchArea(['Stockholm'], ['bordeaux']), null, 'zone non demandée pour cette entreprise');
  assert.equal(matchArea(['Paris', 'Remote - France'], ['bordeaux', 'stockholm']), null);
  assert.equal(matchArea(['Kistamässan'], ['stockholm']), null, 'mots entiers seulement');
  assert.equal(matchArea([], ['bordeaux']), null);
});

test('JobAd Links : une annonce aussi sur Platsbanken porte l’alias JobSearch', () => {
  const hit = {
    id: 'abc',
    headline: 'Developer',
    brief: 'extrait',
    employer: { name: 'ACME' },
    workplace_addresses: [
      { municipality: 'Lund', region: 'Skåne län', region_concept_id: 'CaRE_1nn_cSU' },
      { municipality: 'Solna', region: 'Stockholms län', region_concept_id: 'CifL_Rzy_Mku' },
    ],
    publication_date: '2026-11-10T00:00:00',
    source_links: [
      { label: 'arbetsformedlingen.se', url: 'https://arbetsformedlingen.se/platsbanken/annonser/31713166' },
      { label: 'thehub.io', url: 'https://thehub.io/jobs/1' },
    ],
  };
  const job = linksToJob(hit);

  assert.deepEqual(job?.alsoKnownAs, ['jobtech:31713166']);
  assert.equal(job?.url, 'https://thehub.io/jobs/1');
  assert.equal(job?.location, 'Solna');
  assert.deepEqual(linksToJob({ ...hit, source_links: [hit.source_links[1]!] })?.alsoKnownAs, []);
  assert.equal(linksToJob({ ...hit, source_links: [] }), null);
});
