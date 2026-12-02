/**
 * Public job boards of applicant tracking systems (ATS), read without key. Each ATS returns every
 * open posting: postings are filtered by area and publication date on our side, so a posting older
 * than the look-back window when its company is added never shows up.
 */
import {
  companies as configuredCompanies,
  type Ats,
  type Company,
} from '../../../config/companies.js';
import { searchConfig, type AtsConfig } from '../../../config/search.js';
import { forEachConcurrently } from '../../lib/concurrency.js';
import { toErrorMessage } from '../../lib/errors.js';
import { sourcePolicies } from '../../policy.js';
import type { FetchContext, Job, JobSource, SourceSkip } from '../../types.js';
import { DAY_MS, UNTITLED } from '../shared.js';
import { buildZonePatterns, matchArea, type ZonePatterns } from './area.js';
import { fetchAshbyPostings } from './ashby.js';
import { fetchGreenhousePostings } from './greenhouse.js';
import { fetchLeverPostings } from './lever.js';
import type { Posting, PostingFetcher } from './posting.js';
import { fetchSmartRecruitersPostings } from './smartRecruiters.js';
import { fetchTeamtailorPostings } from './teamtailor.js';

const FETCHERS: Record<Ats, PostingFetcher> = {
  greenhouse: fetchGreenhousePostings,
  lever: fetchLeverPostings,
  'lever-eu': fetchLeverPostings,
  ashby: fetchAshbyPostings,
  smartrecruiters: fetchSmartRecruitersPostings,
  teamtailor: fetchTeamtailorPostings,
};

export class AtsSource implements JobSource {
  readonly name = 'ats';
  private lastWarnings: string[] = [];
  private readonly zonePatterns: ZonePatterns;

  constructor(
    private readonly companies: Company[] = configuredCompanies,
    private readonly config: AtsConfig = searchConfig.ats,
  ) {
    this.zonePatterns = buildZonePatterns(config.zones);
  }

  skip(): SourceSkip | null {
    if (this.companies.length > 0) return null;
    return { kind: 'not-configured', reason: 'config/companies.ts is empty' };
  }

  warnings(): string[] {
    return this.lastWarnings;
  }

  /** Every company is isolated: a career site that is down only loses its own postings. */
  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    this.lastWarnings = [];
    const since = Date.now() - lookbackDays * DAY_MS;
    const jobs: Job[] = [];
    const errors: unknown[] = [];
    await forEachConcurrently(this.companies, this.config.concurrency, async (company) => {
      try {
        jobs.push(...(await this.fetchCompany(company, since)));
      } catch (error) {
        errors.push(error);
        this.lastWarnings.push(`${company.name} (${company.ats}): ${toErrorMessage(error)}`);
      }
    });
    if (errors.length === this.companies.length) throw errors[0];
    return jobs;
  }

  private async fetchCompany(company: Company, since: number): Promise<Job[]> {
    const postings = await FETCHERS[company.ats](company, this.config);
    const jobs: Job[] = [];
    for (const posting of postings) {
      const job = await this.toJob(company, posting, since);
      if (job) jobs.push(job);
    }
    return jobs;
  }

  /** Keeps postings inside the company's areas, published recently; an unknown date is kept. */
  private async toJob(company: Company, posting: Posting, since: number): Promise<Job | null> {
    const match = matchArea(posting.locations, company.areas, this.zonePatterns);
    const published = posting.publishedAt ? Date.parse(posting.publishedAt) : NaN;
    if (!match || (Number.isFinite(published) && published < since)) return null;
    const sourceId = `${company.ats}:${company.site}:${posting.id}`;
    const description =
      typeof posting.description === 'string' ? posting.description : await posting.description();
    return {
      id: `ats:${sourceId}`,
      source: 'ats',
      sourceId,
      area: match.area,
      title: posting.title.trim() || UNTITLED,
      company: company.name,
      location: match.location,
      description,
      url: posting.url,
      publishedAt: Number.isFinite(published) ? new Date(published).toISOString() : null,
      contractType: posting.contractType,
      salary: posting.salary,
      llmAllowed: sourcePolicies.ats.llmAllowed,
    };
  }
}

export const ats = new AtsSource();
