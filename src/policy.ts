/**
 * Usage rules per source. Commitments made to data providers are decided here and nowhere else.
 *
 * France Travail (access request for the "Offres d'emploi" API):
 * - no job is sent to an AI model: `llmAllowed: false`, enforced by src/ai/guard.ts;
 * - no content is kept: `contentInCiLogs: false` (GitHub keeps Actions logs) and
 *   `contentFingerprintInSeen: false` (seen.json only keeps a hash of the job id);
 * - fewer than 20 calls a day: per-run cap in config/search.ts and src/sources/franceTravail.ts.
 */
import type { SourceName } from './types.js';

export interface SourcePolicy {
  /** Whether jobs from this source may be sent to an AI model. */
  llmAllowed: boolean;
  /** Whether job details (title, company, link) may appear in CI logs. */
  contentInCiLogs: boolean;
  /** Whether seen.json may keep the company + title + city hash, on top of the id hash. */
  contentFingerprintInSeen: boolean;
}

export const sourcePolicies: Record<SourceName, SourcePolicy> = {
  'france-travail': { llmAllowed: false, contentInCiLogs: false, contentFingerprintInSeen: false },
  jobtech: { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
  'jobtech-links': { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
  ats: { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
};
