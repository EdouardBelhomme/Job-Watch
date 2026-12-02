/**
 * JobTech JobAd Links: ads of other Swedish job sites (thehub.io, ingenjorsjobb.se…) on top of
 * Platsbanken, with a truncated description. Reference: https://links.api.jobtechdev.se (Swagger).
 */
import { searchConfig, type JobtechLinksConfig } from '../../config/search.js';
import { sourcePolicies } from '../policy.js';
import type { FetchContext, Job, JobSource } from '../types.js';
import { buildSearchParams, fetchAllHits } from './jobtechApi.js';
import { UNTITLED } from './shared.js';

const SEARCH_URL = 'https://links.api.jobtechdev.se/joblinks';
const PLATSBANKEN = /arbetsformedlingen\.se\/platsbanken\/annonser\/(\d+)/;
const DEFAULT_LOCATION = 'Stockholms län';

interface LinksAddress {
  municipality?: string | null;
  region?: string | null;
  region_concept_id?: string | null;
}

export interface LinksHit {
  id: string;
  headline?: string;
  /** Beginning of the ad, truncated to a few hundred characters, without line breaks. */
  brief?: string | null;
  employer?: { name?: string | null };
  workplace_addresses?: LinksAddress[];
  /** Day without time ("2026-11-10T00:00:00"). */
  publication_date?: string;
  source_links?: Array<{ label?: string; url?: string }>;
}

/**
 * An ad also published on Platsbanken exists in JobSearch under that id: the alias lets the
 * deduplication keep the JobSearch version, which has the full description. An ad with several
 * places shows the one inside the requested regions.
 */
export function toJob(
  hit: LinksHit,
  regions: string[] = searchConfig.jobtechLinks.regions,
): Job | null {
  const links = (hit.source_links ?? []).flatMap((link) => (link.url ? [link.url] : []));
  if (links.length === 0) return null;
  const platsbankenIds = links.flatMap((url) => PLATSBANKEN.exec(url)?.[1] ?? []);
  const addresses = hit.workplace_addresses ?? [];
  const inRegion = addresses.find((address) => regions.includes(address.region_concept_id ?? ''));
  const address = inRegion ?? addresses[0];
  return {
    id: `jobtech-links:${hit.id}`,
    source: 'jobtech-links',
    sourceId: hit.id,
    alsoKnownAs: platsbankenIds.map((id) => `jobtech:${id}`),
    area: 'stockholm',
    title: hit.headline?.trim() || UNTITLED,
    company: hit.employer?.name ?? null,
    location: address?.municipality ?? address?.region ?? DEFAULT_LOCATION,
    description: hit.brief ?? '',
    url: links.find((url) => !PLATSBANKEN.test(url)) ?? links[0]!,
    publishedAt: hit.publication_date ?? null,
    contractType: null,
    salary: null,
    llmAllowed: sourcePolicies['jobtech-links'].llmAllowed,
  };
}

export class JobtechLinksSource implements JobSource {
  readonly name = 'jobtech-links';

  constructor(private readonly config: JobtechLinksConfig = searchConfig.jobtechLinks) {}

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    const params = buildSearchParams(this.config, lookbackDays);
    if (this.config.excludeSource) params.set('exclude_source', this.config.excludeSource);
    const hits = await fetchAllHits<LinksHit>(SEARCH_URL, params);
    return hits.flatMap((hit) => toJob(hit, this.config.regions) ?? []);
  }
}

export const jobtechLinks = new JobtechLinksSource();
