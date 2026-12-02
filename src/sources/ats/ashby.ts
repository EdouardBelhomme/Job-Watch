/** Ashby public job posting API: https://developers.ashbyhq.com/docs/public-job-posting-api */
import type { Company } from '../../../config/companies.js';
import { getJson } from '../../lib/http.js';
import { filterBlank } from '../../lib/text.js';
import type { Posting } from './posting.js';

interface AshbyAddress {
  addressLocality?: string;
  addressRegion?: string;
}

interface AshbyJob {
  id?: string;
  title: string;
  location?: string;
  secondaryLocations?: Array<{ location?: string; address?: AshbyAddress }>;
  address?: { postalAddress?: AshbyAddress };
  isListed?: boolean;
  workplaceType?: string | null;
  employmentType?: string;
  descriptionPlain?: string;
  publishedAt?: string;
  jobUrl: string;
  compensation?: { compensationTierSummary?: string | null };
}

function locationsOf(job: AshbyJob): string[] {
  const main = job.address?.postalAddress;
  const secondary = (job.secondaryLocations ?? []).flatMap((place) => [
    place.location,
    place.address?.addressLocality,
    place.address?.addressRegion,
  ]);
  return filterBlank([job.location, main?.addressLocality, main?.addressRegion, ...secondary]);
}

function toPosting(job: AshbyJob): Posting {
  const workplace = job.workplaceType ? `Workplace: ${job.workplaceType}` : null;
  return {
    id: job.id ?? job.jobUrl,
    title: job.title,
    locations: locationsOf(job),
    url: job.jobUrl,
    publishedAt: job.publishedAt ?? null,
    contractType: job.employmentType ?? null,
    salary: job.compensation?.compensationTierSummary ?? null,
    description: filterBlank([job.descriptionPlain, workplace]).join('\n'),
  };
}

export async function fetchAshbyPostings({ site }: Company): Promise<Posting[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(site)}?includeCompensation=true`;
  const data = await getJson<{ jobs: AshbyJob[] }>(url);
  return data.jobs.filter((job) => job.isListed !== false).map(toPosting);
}
