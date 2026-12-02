/**
 * JobTech JobSearch: Platsbanken ads of the Swedish Public Employment Service, with their full
 * description. Reference: https://jobsearch.api.jobtechdev.se (Swagger).
 */
import { searchConfig, type JobtechConfig } from '../../config/search.js';
import { filterBlank } from '../lib/text.js';
import { pickAdUrl } from '../lib/url.js';
import { sourcePolicies } from '../policy.js';
import type { FetchContext, Job, JobSource } from '../types.js';
import { buildSearchParams, fetchAllHits } from './jobtechApi.js';
import { UNTITLED } from './shared.js';

const SEARCH_URL = 'https://jobsearch.api.jobtechdev.se/search';
const PLATSBANKEN_AD_URL = 'https://arbetsformedlingen.se/platsbanken/annonser/';
const DEFAULT_LOCATION = 'Stockholms län';

interface Labelled {
  label?: string | null;
}

export interface JobtechHit {
  id: string;
  headline?: string;
  webpage_url?: string;
  publication_date?: string;
  salary_description?: string | null;
  description?: { text?: string | null };
  employer?: { name?: string | null };
  employment_type?: Labelled;
  duration?: Labelled;
  /** Heltid (full time) or Deltid (part time). */
  working_hours_type?: Labelled;
  workplace_address?: {
    municipality?: string | null;
    region?: string | null;
    city?: string | null;
  };
  application_details?: { url?: string | null };
}

/**
 * The application link usually leads to the employer's site and is preferred when it shows the
 * ad; for a form or a job list, the Platsbanken page is kept.
 */
export function toJob(hit: JobtechHit): Job {
  const address = hit.workplace_address;
  const contract = filterBlank([
    hit.employment_type?.label,
    hit.duration?.label,
    hit.working_hours_type?.label,
  ]);
  const adPage = hit.webpage_url || `${PLATSBANKEN_AD_URL}${hit.id}`;
  return {
    id: `jobtech:${hit.id}`,
    source: 'jobtech',
    sourceId: hit.id,
    area: 'stockholm',
    title: hit.headline?.trim() || UNTITLED,
    company: hit.employer?.name ?? null,
    location: address?.municipality ?? address?.city ?? address?.region ?? DEFAULT_LOCATION,
    description: hit.description?.text ?? '',
    url: pickAdUrl(hit.application_details?.url, adPage),
    publishedAt: hit.publication_date ?? null,
    contractType: contract.length > 0 ? contract.join(' – ') : null,
    salary: hit.salary_description || null,
    llmAllowed: sourcePolicies.jobtech.llmAllowed,
  };
}

export class JobtechSource implements JobSource {
  readonly name = 'jobtech';

  constructor(private readonly config: JobtechConfig = searchConfig.jobtech) {}

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    const params = buildSearchParams(this.config, lookbackDays);
    const hits = await fetchAllHits<JobtechHit>(SEARCH_URL, params);
    return hits.map(toJob);
  }
}

export const jobtech = new JobtechSource();
