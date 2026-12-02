/**
 * Teamtailor career sites. The documented API needs a key held by the company, so the public
 * JSON Feed of each career site (/jobs.json) is read instead. It seems capped at 100 postings.
 */
import type { Company } from '../../../config/companies.js';
import { htmlToText } from '../../lib/html.js';
import { getJson } from '../../lib/http.js';
import { filterBlank } from '../../lib/text.js';
import type { Posting } from './posting.js';

/** `next_url` is the paging field of the JSON Feed standard; a few pages at most, by caution. */
const MAX_PAGES = 5;

interface TeamtailorItem {
  id: string;
  title: string;
  url: string;
  date_published?: string;
  content_html?: string;
  _jobposting?: {
    employmentType?: string;
    jobLocation?: Array<{ address?: { addressLocality?: string; addressRegion?: string } }>;
  };
}

interface TeamtailorFeed {
  items?: TeamtailorItem[];
  next_url?: string;
}

function toPosting(item: TeamtailorItem): Posting {
  const places = item._jobposting?.jobLocation ?? [];
  return {
    id: item.id,
    title: item.title,
    locations: filterBlank(
      places.flatMap((place) => [place.address?.addressLocality, place.address?.addressRegion]),
    ),
    url: item.url,
    publishedAt: item.date_published ?? null,
    contractType: item._jobposting?.employmentType ?? null,
    salary: null,
    description: htmlToText(item.content_html),
  };
}

export async function fetchTeamtailorPostings({ site }: Company): Promise<Posting[]> {
  const items: TeamtailorItem[] = [];
  let url: string | undefined = `https://${site}/jobs.json`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const feed: TeamtailorFeed = await getJson<TeamtailorFeed>(url);
    items.push(...(feed.items ?? []));
    url = feed.next_url;
  }
  return items.map(toPosting);
}
