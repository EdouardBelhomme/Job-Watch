/**
 * Classification of an AI-rated job. The AI rating decides the block, after two safeguards
 * applied here rather than trusted to the model:
 * - the rating is capped when the assessment reports fluent Swedish, a senior role or at least
 *   `cap.minYears` years of experience;
 * - a job that keywords see as senior or requiring fluent Swedish never reaches the top block.
 * Below the `borderline` threshold the block is null: the job is not sent. Without an
 * assessment, the job keeps its keyword block.
 */
import { aiConfig, type AiConfig } from '../../config/ai.js';
import type { AiAssessment, Block, CapReason, ScoredJob, TopExclusion } from '../types.js';

function blockForRating(rating: number, thresholds: AiConfig['thresholds']): Block | null {
  if (rating >= thresholds.top) return 'top';
  if (rating >= thresholds.review) return 'review';
  if (rating >= thresholds.borderline) return 'borderline';
  return null;
}

function capReasonsOf(ai: AiAssessment, cap: AiConfig['cap']): CapReason[] {
  const reasons: CapReason[] = [];
  if (ai.language === 'swedish_required') reasons.push('swedish-required');
  if (ai.seniority === 'senior') reasons.push('senior');
  if (ai.yearsRequired !== null && ai.yearsRequired >= cap.minYears) reasons.push('years-required');
  return reasons;
}

function topExclusionsOf(job: ScoredJob): TopExclusion[] {
  const exclusions: TopExclusion[] = [];
  if (job.seniorTitle) exclusions.push('senior');
  if (job.flags.includes('swedish-required')) exclusions.push('swedish-required');
  return exclusions;
}

export function applyAssessment(
  job: ScoredJob,
  assessment: AiAssessment | undefined,
  config: Pick<AiConfig, 'thresholds' | 'cap'> = aiConfig,
): ScoredJob {
  if (!assessment) return job;
  const capReasons = capReasonsOf(assessment, config.cap);
  const capped = capReasons.length > 0 && assessment.relevance > config.cap.maxRating;
  const aiRating = capped ? config.cap.maxRating : assessment.relevance;
  const rated = blockForRating(aiRating, config.thresholds);
  const exclusions = topExclusionsOf(job);
  const keptOutOfTop = rated === 'top' && exclusions.length > 0;
  return {
    ...job,
    ai: assessment,
    aiRating,
    block: keptOutOfTop ? 'review' : rated,
    ...(capped ? { aiCapReasons: capReasons } : {}),
    ...(keptOutOfTop ? { topExclusions: exclusions } : {}),
  };
}
