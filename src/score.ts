/** Keyword scoring: turns a Job into a ScoredJob with a score, reasons, tags, flags and a block. */
import { flagRules, rules, thresholds, titleExclusions, type Rule } from '../config/scoring.js';
import { normalizeText } from './lib/text.js';
import type { Block, Job, ScoredJob } from './types.js';

/** Highest score of a capped job: the top of the borderline block. */
const CAPPED_SCORE = thresholds.review - 1;

interface RuleOutcome {
  score: number;
  reasons: string[];
  tags: string[];
}

function blockOf(score: number): Block | null {
  if (score >= thresholds.top) return 'top';
  if (score >= thresholds.review) return 'review';
  if (score >= thresholds.borderline) return 'borderline';
  return null;
}

function describeRule(rule: Rule): string {
  if (rule.weight === 0) return rule.label;
  return `${rule.label} (${rule.weight > 0 ? '+' : ''}${rule.weight})`;
}

/** Sums the weights of the fired rules; a senior title cancels a junior bonus from the description. */
function applyRules(fired: Rule[], title: string, seniorTitle: boolean): RuleOutcome {
  const outcome: RuleOutcome = { score: 0, reasons: [], tags: [] };
  for (const rule of fired) {
    if (rule.role === 'junior' && seniorTitle && !rule.pattern.test(title)) {
      outcome.reasons.push(`${rule.label} (cancelled: senior title)`);
      continue;
    }
    outcome.score += rule.weight;
    outcome.reasons.push(describeRule(rule));
    if (rule.tag) outcome.tags.push(rule.tag);
  }
  return outcome;
}

/** Keeps a senior or other-technology title in the borderline block. */
function capScore(outcome: RuleOutcome, seniorTitle: boolean, otherTechTitle: boolean): void {
  if ((!seniorTitle && !otherTechTitle) || outcome.score <= CAPPED_SCORE) return;
  const why = [seniorTitle ? 'senior' : null, otherTechTitle ? 'other technology' : null]
    .filter(Boolean)
    .join(', ');
  outcome.reasons.push(`Capped at ${CAPPED_SCORE} instead of ${outcome.score} (${why} title)`);
  outcome.score = CAPPED_SCORE;
}

export function scoreJob(job: Job): ScoredJob {
  const title = normalizeText(job.title);
  const full = `${title}\n${normalizeText(job.description)}`;
  const excluded = titleExclusions.some((pattern) => pattern.test(title));
  const fired = rules.filter((rule) => rule.pattern.test(rule.scope === 'title' ? title : full));
  const seniorTitle = fired.some((rule) => rule.role === 'senior-title');
  const otherTechTitle = fired.some((rule) => rule.role === 'other-tech-title');
  const eligible = fired.some((rule) => rule.role === 'entry');
  const outcome = applyRules(fired, title, seniorTitle);
  capScore(outcome, seniorTitle, otherTechTitle);
  const flags = flagRules.filter((rule) => rule.pattern.test(full)).map((rule) => rule.flag);
  const block = excluded || !eligible ? null : blockOf(outcome.score);
  return { ...job, ...outcome, flags, excluded, seniorTitle, eligible, block };
}

/** Order inside a mail block: AI-rated jobs first by rating, then by keyword score. */
export function compareByRelevance(a: ScoredJob, b: ScoredJob): number {
  return (b.aiRating ?? -1) - (a.aiRating ?? -1) || b.score - a.score;
}
