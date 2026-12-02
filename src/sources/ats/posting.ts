/** Common format of the ATS adapters, before filtering by area and publication date. */
import type { Company } from '../../../config/companies.js';
import type { AtsConfig } from '../../../config/search.js';

export interface Posting {
  id: string;
  title: string;
  /** Every known place of the posting: city, region, secondary offices… */
  locations: string[];
  url: string;
  publishedAt: string | null;
  contractType: string | null;
  salary: string | null;
  /** Plain text, or a loader when the description needs one more call (SmartRecruiters). */
  description: string | (() => Promise<string>);
}

/** Reads every open posting of one company; throws when the board cannot be read. */
export type PostingFetcher = (company: Company, config: AtsConfig) => Promise<Posting[]>;
