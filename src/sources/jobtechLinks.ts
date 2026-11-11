import { searchConfig } from '../../config/search.js';
import { request } from '../http.js';
import { sourcePolicies } from '../policy.js';
import type { FetchContext, Job, JobSource } from '../types.js';

// JobAd Links : annonces d'autres sites suédois (thehub.io, ingenjorsjobb.se, studentjob.se…) en plus
// de Platsbanken. Documentation : https://links.api.jobtechdev.se (Swagger, v1.4.5). Aucune clé.
// Format confirmé par appel réel le 11/11/2026.
const SEARCH_URL = 'https://links.api.jobtechdev.se/joblinks';
const PAGE_SIZE = 100; // maximum accepté par l'API
const MAX_OFFSET = 2000; // plafond de l'API

interface LinksAddress {
  municipality?: string | null;
  region?: string | null;
  region_concept_id?: string | null;
}

interface LinksHit {
  id: string;
  headline?: string;
  /** Début de l'annonce, tronqué (quelques centaines de caractères) et sans sauts de ligne. */
  brief?: string | null;
  employer?: { name?: string | null };
  workplace_addresses?: LinksAddress[];
  /** Date sans heure (« 2026-11-10T00:00:00 »). */
  publication_date?: string;
  source_links?: Array<{ label?: string; url?: string }>;
}

interface LinksResponse {
  total: { value: number };
  hits: LinksHit[];
}

const PLATSBANKEN = /arbetsformedlingen\.se\/platsbanken\/annonser\/(\d+)/;

export function toJob(hit: LinksHit, regions: string[] = searchConfig.jobtechLinks.regions): Job | null {
  const links = (hit.source_links ?? []).flatMap((link) => (link.url ? [link.url] : []));
  if (links.length === 0) return null;

  // Une annonce aussi publiée sur Platsbanken existe dans JobSearch sous cet identifiant :
  // l'alias permet à l'orchestrateur de garder la version JobSearch (description complète).
  // Sans effet tant que `excludeSource` écarte Platsbanken côté serveur ; utile si on le retire.
  const platsbankenIds = links.flatMap((url) => PLATSBANKEN.exec(url)?.[1] ?? []);

  // Une annonce peut avoir plusieurs lieux : on affiche celui qui est dans la zone demandée.
  const addresses = hit.workplace_addresses ?? [];
  const address = addresses.find((a) => a.region_concept_id && regions.includes(a.region_concept_id)) ?? addresses[0];

  return {
    id: `jobtech-links:${hit.id}`,
    source: 'jobtech-links',
    sourceId: hit.id,
    alsoKnownAs: platsbankenIds.map((id) => `jobtech:${id}`),
    area: 'stockholm',
    title: hit.headline?.trim() || '(sans titre)',
    company: hit.employer?.name ?? null,
    location: address?.municipality ?? address?.region ?? 'Stockholms län',
    description: hit.brief ?? '',
    // De préférence le site d'origine plutôt que la copie sur Platsbanken.
    url: links.find((url) => !PLATSBANKEN.test(url)) ?? links[0]!,
    publishedAt: hit.publication_date ?? null,
    contractType: null,
    experience: null,
    salary: null,
    llmAllowed: sourcePolicies['jobtech-links'].llmAllowed,
  };
}

export const jobtechLinks: JobSource = {
  name: 'jobtech-links',

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    const { regions, occupationFields, excludeSource } = searchConfig.jobtechLinks;
    const jobs: Job[] = [];
    let fetched = 0;

    for (let offset = 0; offset <= MAX_OFFSET; offset += PAGE_SIZE) {
      const params = new URLSearchParams({
        // Comme pour JobSearch, un nombre seul = « publié dans les N dernières minutes ».
        'published-after': String(lookbackDays * 24 * 60),
        sort: 'pubdate-desc',
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      for (const region of regions) params.append('region', region);
      for (const field of occupationFields) params.append('occupation-field', field);
      if (excludeSource) params.set('exclude_source', excludeSource);

      const res = await request(`${SEARCH_URL}?${params}`);
      const data = (await res.json()) as LinksResponse;
      fetched += data.hits.length;
      for (const hit of data.hits) {
        const job = toJob(hit, regions);
        if (job) jobs.push(job);
      }

      if (data.hits.length < PAGE_SIZE || fetched >= data.total.value) break;
    }

    return jobs;
  },
};
