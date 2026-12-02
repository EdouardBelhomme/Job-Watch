/** Greenhouse job board: https://developers.greenhouse.io/job-board.html */
import type { Company } from '../../../config/companies.js';
import { htmlToText } from '../../lib/html.js';
import { getJson } from '../../lib/http.js';
import { filterBlank } from '../../lib/text.js';
import type { Posting } from './posting.js';

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  /** Present in real answers, missing from the documented example. */
  first_published?: string;
  location?: { name?: string };
  offices?: Array<{ name?: string; location?: string | null }>;
  /** HTML whose tags are themselves encoded as entities, hence the double decoding. */
  content?: string;
}

function toPosting(job: GreenhouseJob): Posting {
  const offices = (job.offices ?? []).flatMap((office) => [office.name, office.location]);
  return {
    id: String(job.id),
    title: job.title,
    locations: filterBlank([job.location?.name, ...offices]),
    url: job.absolute_url,
    publishedAt: job.first_published ?? job.updated_at ?? null,
    contractType: null,
    salary: null,
    description: htmlToText(htmlToText(job.content)),
  };
}

export async function fetchGreenhousePostings({ site }: Company): Promise<Posting[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(site)}/jobs?content=true`;
  const data = await getJson<{ jobs: GreenhouseJob[] }>(url);
  return data.jobs.map(toPosting);
}
