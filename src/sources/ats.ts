import { companies, type Ats, type Company } from '../../config/companies.js';
import { searchConfig } from '../../config/search.js';
import { request } from '../http.js';
import { sourcePolicies } from '../policy.js';
import { normalizeText } from '../score.js';
import { htmlToText } from '../text.js';
import type { Area, FetchContext, Job, JobSource } from '../types.js';

/**
 * API publiques des ATS, sans clé. Formats vérifiés le 11/11/2026 :
 *  - Greenhouse      https://developers.greenhouse.io/job-board.html
 *  - Lever           https://github.com/lever/postings-api
 *  - Ashby           https://developers.ashbyhq.com/docs/public-job-posting-api
 *  - SmartRecruiters https://developers.smartrecruiters.com/docs/endpoints
 *  - Teamtailor      l'API documentée (docs.teamtailor.com) exige une clé détenue par l'entreprise :
 *                    on lit le flux JSON Feed public de chaque site carrières (/jobs.json).
 */

/** Offre telle que renvoyée par un ATS, avant filtrage par lieu et par date. */
interface Posting {
  id: string;
  title: string;
  /** Tous les lieux connus de l'offre (ville, région, bureaux secondaires…). */
  locations: string[];
  url: string;
  publishedAt: string | null;
  contractType: string | null;
  salary: string | null;
  /** Texte brut. Une fonction quand la description demande un appel de plus (SmartRecruiters). */
  description: string | (() => Promise<string>);
}

async function getJson<T>(url: string): Promise<T> {
  return (await (await request(url)).json()) as T;
}

const clean = (values: Array<string | null | undefined>) => values.filter((v): v is string => Boolean(v?.trim()));

// --- Greenhouse : GET /v1/boards/{board_token}/jobs?content=true ---
interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  /** Présent dans les réponses réelles, absent de l'exemple de la documentation. */
  first_published?: string;
  location?: { name?: string };
  offices?: Array<{ name?: string; location?: string | null }>;
  /** HTML dont les balises sont elles-mêmes encodées en entités. */
  content?: string;
}

async function greenhouse({ site }: Company): Promise<Posting[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(site)}/jobs?content=true`;
  const data = await getJson<{ jobs: GreenhouseJob[] }>(url);
  return data.jobs.map((job) => ({
    id: String(job.id),
    title: job.title,
    locations: clean([job.location?.name, ...(job.offices ?? []).flatMap((o) => [o.name, o.location])]),
    url: job.absolute_url,
    publishedAt: job.first_published ?? job.updated_at ?? null,
    contractType: null,
    salary: null,
    description: htmlToText(htmlToText(job.content)),
  }));
}

// --- Lever : GET /v0/postings/{site}?mode=json (instance globale ou européenne) ---
interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  /** Millisecondes. Présent dans les réponses réelles, absent du tableau de la documentation. */
  createdAt?: number;
  categories?: { location?: string; commitment?: string; allLocations?: string[] };
  workplaceType?: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: Array<{ text?: string; content?: string }>;
  salaryDescriptionPlain?: string;
}

async function lever({ site, ats }: Company): Promise<Posting[]> {
  const host = ats === 'lever-eu' ? 'api.eu.lever.co' : 'api.lever.co';
  const data = await getJson<LeverPosting[]>(`https://${host}/v0/postings/${encodeURIComponent(site)}?mode=json`);
  return data.map((posting) => ({
    id: posting.id,
    title: posting.text,
    locations: clean([posting.categories?.location, ...(posting.categories?.allLocations ?? [])]),
    url: posting.hostedUrl,
    publishedAt: posting.createdAt ? new Date(posting.createdAt).toISOString() : null,
    contractType: posting.categories?.commitment ?? null,
    salary: posting.salaryDescriptionPlain?.trim() || null,
    description: clean([
      posting.descriptionPlain,
      ...(posting.lists ?? []).map((list) => `${list.text ?? ''}\n${htmlToText(list.content)}`),
      posting.additionalPlain,
      posting.workplaceType && posting.workplaceType !== 'unspecified' ? `Workplace: ${posting.workplaceType}` : null,
    ]).join('\n'),
  }));
}

// --- Ashby : GET /posting-api/job-board/{JOB_BOARD_NAME}?includeCompensation=true ---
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

async function ashby({ site }: Company): Promise<Posting[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(site)}?includeCompensation=true`;
  const data = await getJson<{ jobs: AshbyJob[] }>(url);
  return data.jobs
    .filter((job) => job.isListed !== false)
    .map((job) => ({
      id: job.id ?? job.jobUrl,
      title: job.title,
      locations: clean([
        job.location,
        job.address?.postalAddress?.addressLocality,
        job.address?.postalAddress?.addressRegion,
        ...(job.secondaryLocations ?? []).flatMap((s) => [s.location, s.address?.addressLocality, s.address?.addressRegion]),
      ]),
      url: job.jobUrl,
      publishedAt: job.publishedAt ?? null,
      contractType: job.employmentType ?? null,
      salary: job.compensation?.compensationTierSummary ?? null,
      description: clean([job.descriptionPlain, job.workplaceType ? `Workplace: ${job.workplaceType}` : null]).join('\n'),
    }));
}

// --- SmartRecruiters : GET /v1/companies/{companyIdentifier}/postings, détail par `ref` ---
const SR_COUNTRIES: Record<Area, string> = { bordeaux: 'fr', stockholm: 'se' };
const SR_PAGE_SIZE = 100;

interface SrPosting {
  id: string;
  name: string;
  ref: string;
  releasedDate?: string;
  location?: { city?: string; region?: string; fullLocation?: string; remote?: boolean; hybrid?: boolean };
  typeOfEmployment?: { label?: string };
}

interface SrDetail {
  jobAd?: { sections?: Record<string, { title?: string; text?: string } | undefined> };
}

async function smartRecruiters({ site, areas }: Company): Promise<Posting[]> {
  const postings: Posting[] = [];
  for (const country of new Set(areas.map((area) => SR_COUNTRIES[area]))) {
    for (let page = 0; page < searchConfig.ats.smartRecruitersMaxPages; page++) {
      const params = new URLSearchParams({ country, limit: String(SR_PAGE_SIZE), offset: String(page * SR_PAGE_SIZE) });
      const data = await getJson<{ totalFound: number; content: SrPosting[] }>(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(site)}/postings?${params}`,
      );
      for (const posting of data.content) {
        postings.push({
          id: posting.id,
          title: posting.name,
          locations: clean([posting.location?.city, posting.location?.region, posting.location?.fullLocation]),
          // La liste ne donne pas l'adresse publique ; ce format est celui du champ postingUrl du détail.
          url: `https://jobs.smartrecruiters.com/${encodeURIComponent(site)}/${posting.id}`,
          publishedAt: posting.releasedDate ?? null,
          contractType: posting.typeOfEmployment?.label ?? null,
          salary: null,
          // La liste ne contient pas le texte : un appel de détail, seulement pour les offres retenues.
          description: async () => {
            const detail = await getJson<SrDetail>(posting.ref);
            const sections = detail.jobAd?.sections ?? {};
            const text = ['jobDescription', 'qualifications', 'additionalInformation'].map((key) => htmlToText(sections[key]?.text));
            if (posting.location?.hybrid) text.push('Hybrid');
            if (posting.location?.remote) text.push('Fully remote');
            return clean(text).join('\n');
          },
        });
      }
      if (data.content.length < SR_PAGE_SIZE || (page + 1) * SR_PAGE_SIZE >= data.totalFound) break;
    }
  }
  return postings;
}

// --- Teamtailor : flux JSON Feed du site carrières, GET https://{site}/jobs.json ---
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

async function teamtailor({ site }: Company): Promise<Posting[]> {
  const items: TeamtailorItem[] = [];
  let url: string | undefined = `https://${site}/jobs.json`;
  // `next_url` est le champ de pagination de la norme JSON Feed ; cinq pages au plus par prudence.
  for (let page = 0; url && page < 5; page++) {
    const feed: { items?: TeamtailorItem[]; next_url?: string } = await getJson(url);
    items.push(...(feed.items ?? []));
    url = feed.next_url;
  }
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    locations: clean((item._jobposting?.jobLocation ?? []).flatMap((place) => [place.address?.addressLocality, place.address?.addressRegion])),
    url: item.url,
    publishedAt: item.date_published ?? null,
    contractType: item._jobposting?.employmentType ?? null,
    salary: null,
    description: htmlToText(item.content_html),
  }));
}

const fetchers: Record<Ats, (company: Company) => Promise<Posting[]>> = {
  greenhouse,
  lever,
  'lever-eu': lever,
  ashby,
  smartrecruiters: smartRecruiters,
  teamtailor,
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const zonePatterns = Object.fromEntries(
  Object.entries(searchConfig.ats.zones).map(([area, places]) => [
    area,
    new RegExp(`(?<![a-z])(${places.map(escapeRegExp).join('|')})(?![a-z])`),
  ]),
) as Record<Area, RegExp>;

/** Zone d'une offre d'après ses lieux, parmi les zones demandées ; null si elle est ailleurs. */
export function matchArea(locations: string[], areas: Area[]): { area: Area; location: string } | null {
  for (const location of locations) {
    const normalized = normalizeText(location);
    for (const area of areas) {
      if (zonePatterns[area].test(normalized)) return { area, location };
    }
  }
  return null;
}

async function fetchCompany(company: Company, since: number): Promise<Job[]> {
  const postings = await fetchers[company.ats](company);
  const jobs: Job[] = [];
  for (const posting of postings) {
    const match = matchArea(posting.locations, company.areas);
    if (!match) continue;
    // Un ATS renvoie toutes les offres ouvertes : on ne garde que les récentes (date inconnue = gardée).
    const published = posting.publishedAt ? Date.parse(posting.publishedAt) : NaN;
    if (Number.isFinite(published) && published < since) continue;

    const sourceId = `${company.ats}:${company.site}:${posting.id}`;
    jobs.push({
      id: `ats:${sourceId}`,
      source: 'ats',
      sourceId,
      area: match.area,
      title: posting.title.trim() || '(sans titre)',
      company: company.name,
      location: match.location,
      description: typeof posting.description === 'string' ? posting.description : await posting.description(),
      url: posting.url,
      publishedAt: Number.isFinite(published) ? new Date(published).toISOString() : null,
      contractType: posting.contractType,
      experience: null,
      salary: posting.salary,
      llmAllowed: sourcePolicies.ats.llmAllowed,
    });
  }
  return jobs;
}

let warnings: string[] = [];

export const ats: JobSource = {
  name: 'ats',

  skip() {
    return companies.length > 0 ? null : { kind: 'not-configured', reason: 'config/companies.ts est vide' };
  },

  warnings: () => warnings,

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    warnings = [];
    const since = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
    const jobs: Job[] = [];
    const errors: unknown[] = [];

    // Chaque entreprise est isolée : un site carrières en panne ne fait perdre que ses offres.
    const queue = [...companies];
    const worker = async () => {
      for (let company = queue.shift(); company; company = queue.shift()) {
        try {
          jobs.push(...(await fetchCompany(company, since)));
        } catch (err) {
          errors.push(err);
          warnings.push(`${company.name} (${company.ats}) : ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: searchConfig.ats.concurrency }, worker));

    if (errors.length === companies.length) throw errors[0];
    return jobs;
  },
};
