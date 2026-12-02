/**
 * SmartRecruiters postings API: https://developers.smartrecruiters.com/docs/endpoints
 * The list is paged per country and filtered by location on our side, so that suburbs such as
 * Mérignac or Pessac are not lost. The list has no description: one detail call per posting kept.
 * Beware: an unknown company id answers 200 with no posting.
 */
import type { Company } from '../../../config/companies.js';
import type { AtsConfig } from '../../../config/search.js';
import { htmlToText } from '../../lib/html.js';
import { getJson } from '../../lib/http.js';
import { filterBlank } from '../../lib/text.js';
import type { Area } from '../../types.js';
import type { Posting } from './posting.js';

const COUNTRIES: Record<Area, string> = { bordeaux: 'fr', stockholm: 'se' };
const PAGE_SIZE = 100;
const DESCRIPTION_SECTIONS = ['jobDescription', 'qualifications', 'additionalInformation'];

interface SrLocation {
  city?: string;
  region?: string;
  fullLocation?: string;
  remote?: boolean;
  hybrid?: boolean;
}

interface SrPosting {
  id: string;
  name: string;
  ref: string;
  releasedDate?: string;
  location?: SrLocation;
  typeOfEmployment?: { label?: string };
}

interface SrPage {
  totalFound: number;
  content: SrPosting[];
}

interface SrDetail {
  jobAd?: { sections?: Record<string, { title?: string; text?: string } | undefined> };
}

async function fetchDescription(posting: SrPosting): Promise<string> {
  const detail = await getJson<SrDetail>(posting.ref);
  const sections = detail.jobAd?.sections ?? {};
  const text = DESCRIPTION_SECTIONS.map((key) => htmlToText(sections[key]?.text));
  if (posting.location?.hybrid) text.push('Hybrid');
  if (posting.location?.remote) text.push('Fully remote');
  return filterBlank(text).join('\n');
}

/** The list does not give the public address; this format is the `postingUrl` of the detail. */
function toPosting(site: string, posting: SrPosting): Posting {
  const location = posting.location;
  return {
    id: posting.id,
    title: posting.name,
    locations: filterBlank([location?.city, location?.region, location?.fullLocation]),
    url: `https://jobs.smartrecruiters.com/${encodeURIComponent(site)}/${posting.id}`,
    publishedAt: posting.releasedDate ?? null,
    contractType: posting.typeOfEmployment?.label ?? null,
    salary: null,
    description: () => fetchDescription(posting),
  };
}

async function fetchCountry(site: string, country: string, maxPages: number): Promise<Posting[]> {
  const postings: Posting[] = [];
  const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(site)}/postings`;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      country,
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
    });
    const data = await getJson<SrPage>(`${base}?${params}`);
    postings.push(...data.content.map((posting) => toPosting(site, posting)));
    if (data.content.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= data.totalFound) break;
  }
  return postings;
}

export async function fetchSmartRecruitersPostings(
  { site, areas }: Company,
  config: AtsConfig,
): Promise<Posting[]> {
  const postings: Posting[] = [];
  for (const country of new Set(areas.map((area) => COUNTRIES[area]))) {
    postings.push(...(await fetchCountry(site, country, config.smartRecruitersMaxPages)));
  }
  return postings;
}
