/** Lever postings API, global or European instance: https://github.com/lever/postings-api */
import type { Company } from '../../../config/companies.js';
import { htmlToText } from '../../lib/html.js';
import { getJson } from '../../lib/http.js';
import { filterBlank } from '../../lib/text.js';
import type { Posting } from './posting.js';

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  /** Milliseconds. Present in real answers, missing from the documented fields. */
  createdAt?: number;
  categories?: { location?: string; commitment?: string; allLocations?: string[] };
  workplaceType?: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: Array<{ text?: string; content?: string }>;
  salaryDescriptionPlain?: string;
}

function describe(posting: LeverPosting): string {
  const lists = (posting.lists ?? []).map(
    (list) => `${list.text ?? ''}\n${htmlToText(list.content)}`,
  );
  const workplace = posting.workplaceType;
  const known = workplace && workplace !== 'unspecified' ? `Workplace: ${workplace}` : null;
  return filterBlank([posting.descriptionPlain, ...lists, posting.additionalPlain, known]).join(
    '\n',
  );
}

function toPosting(posting: LeverPosting): Posting {
  const categories = posting.categories;
  return {
    id: posting.id,
    title: posting.text,
    locations: filterBlank([categories?.location, ...(categories?.allLocations ?? [])]),
    url: posting.hostedUrl,
    publishedAt: posting.createdAt ? new Date(posting.createdAt).toISOString() : null,
    contractType: categories?.commitment ?? null,
    salary: posting.salaryDescriptionPlain?.trim() || null,
    description: describe(posting),
  };
}

export async function fetchLeverPostings({ site, ats }: Company): Promise<Posting[]> {
  const host = ats === 'lever-eu' ? 'api.eu.lever.co' : 'api.lever.co';
  const url = `https://${host}/v0/postings/${encodeURIComponent(site)}?mode=json`;
  const data = await getJson<LeverPosting[]>(url);
  return data.map(toPosting);
}
