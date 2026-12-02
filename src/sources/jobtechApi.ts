/**
 * Search conventions shared by the two JobTech APIs (JobSearch and JobAd Links): same paging,
 * same filters, no key.
 */
import type { JobtechConfig } from '../../config/search.js';
import { getJson } from '../lib/http.js';

/** Largest page and offset accepted by both APIs. */
const PAGE_SIZE = 100;
const MAX_OFFSET = 2000;
const MINUTES_PER_DAY = 24 * 60;

interface SearchPage<T> {
  total: { value: number };
  hits: T[];
}

/** A bare number in `published-after` means "published in the last N minutes". */
export function buildSearchParams(config: JobtechConfig, lookbackDays: number): URLSearchParams {
  const params = new URLSearchParams({
    'published-after': String(lookbackDays * MINUTES_PER_DAY),
    sort: 'pubdate-desc',
    limit: String(PAGE_SIZE),
    offset: '0',
  });
  for (const region of config.regions) params.append('region', region);
  for (const field of config.occupationFields) params.append('occupation-field', field);
  return params;
}

/** Reads every page of a search, within the offset limit of the API. */
export async function fetchAllHits<T>(searchUrl: string, params: URLSearchParams): Promise<T[]> {
  const hits: T[] = [];
  for (let offset = 0; offset <= MAX_OFFSET; offset += PAGE_SIZE) {
    params.set('offset', String(offset));
    const page = await getJson<SearchPage<T>>(`${searchUrl}?${params}`);
    hits.push(...page.hits);
    if (page.hits.length < PAGE_SIZE || hits.length >= page.total.value) break;
  }
  return hits;
}
