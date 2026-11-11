import { searchConfig } from '../../config/search.js';
import { request } from '../http.js';
import { sourcePolicies } from '../policy.js';
import { pickAdUrl } from '../url.js';
import type { FetchContext, Job, JobSource } from '../types.js';

// Documentation : https://jobsearch.api.jobtechdev.se (Swagger). Aucune clé nécessaire.
const SEARCH_URL = 'https://jobsearch.api.jobtechdev.se/search';
const PAGE_SIZE = 100; // maximum accepté par l'API
const MAX_OFFSET = 2000; // plafond de l'API

interface Labelled {
  label?: string | null;
}

export interface JobtechHit {
  id: string;
  headline?: string;
  webpage_url?: string;
  publication_date?: string;
  experience_required?: boolean;
  salary_description?: string | null;
  description?: { text?: string | null };
  employer?: { name?: string | null };
  employment_type?: Labelled;
  duration?: Labelled;
  /** Heltid / Deltid. */
  working_hours_type?: Labelled;
  workplace_address?: { municipality?: string | null; region?: string | null; city?: string | null };
  application_details?: { url?: string | null };
}

interface JobtechResponse {
  total: { value: number };
  hits: JobtechHit[];
}

export function toJob(hit: JobtechHit): Job {
  const address = hit.workplace_address;
  const contract = [hit.employment_type?.label, hit.duration?.label, hit.working_hours_type?.label].filter(Boolean).join(' – ');
  return {
    id: `jobtech:${hit.id}`,
    source: 'jobtech',
    sourceId: hit.id,
    area: 'stockholm',
    title: hit.headline?.trim() ?? '(sans titre)',
    company: hit.employer?.name ?? null,
    location: address?.municipality ?? address?.city ?? address?.region ?? 'Stockholms län',
    description: hit.description?.text ?? '',
    // Le lien de candidature mène en général au site de l'entreprise : on le préfère s'il affiche
    // l'annonce. Si c'est un formulaire ou une liste d'offres, on garde la page Platsbanken.
    url: pickAdUrl(hit.application_details?.url, hit.webpage_url || `https://arbetsformedlingen.se/platsbanken/annonser/${hit.id}`),
    publishedAt: hit.publication_date ?? null,
    contractType: contract || null,
    experience: hit.experience_required === undefined ? null : hit.experience_required ? 'Expérience demandée' : 'Débutant accepté',
    salary: hit.salary_description || null,
    llmAllowed: sourcePolicies.jobtech.llmAllowed,
  };
}

export const jobtech: JobSource = {
  name: 'jobtech',

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    const { regions, occupationFields } = searchConfig.jobtech;
    const jobs: Job[] = [];

    for (let offset = 0; offset <= MAX_OFFSET; offset += PAGE_SIZE) {
      const params = new URLSearchParams({
        // Un nombre seul = « publié dans les N dernières minutes ».
        'published-after': String(lookbackDays * 24 * 60),
        sort: 'pubdate-desc',
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      for (const region of regions) params.append('region', region);
      for (const field of occupationFields) params.append('occupation-field', field);

      const res = await request(`${SEARCH_URL}?${params}`);
      const data = (await res.json()) as JobtechResponse;
      jobs.push(...data.hits.map(toJob));

      if (data.hits.length < PAGE_SIZE || jobs.length >= data.total.value) break;
    }

    return jobs;
  },
};
