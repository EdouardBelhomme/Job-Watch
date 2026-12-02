/** Shared test fixtures: job factories, empty run counts and HTML counting helpers. */
import { scoreJob } from '../src/score.js';
import type { AiAssessment, Job, RunStats, ScoredJob } from '../src/types.js';

/** A Stockholm job from JobTech, whose ad link is derived from its id. */
export function makeJob(overrides: Partial<Job> = {}): Job {
  const id = overrides.id ?? 'jobtech:1';
  return {
    id,
    source: 'jobtech',
    sourceId: '1',
    area: 'stockholm',
    title: 'Frontendutvecklare',
    company: 'Deploja AB',
    location: 'Stockholm',
    description: 'React och JavaScript.',
    url: `https://arbetsformedlingen.se/platsbanken/annonser/${id.replace(/[^a-z0-9]+/gi, '-')}`,
    publishedAt: null,
    contractType: null,
    salary: null,
    llmAllowed: true,
    ...overrides,
  };
}

export function makeScoredJob(overrides: Partial<Job> = {}): ScoredJob {
  return scoreJob(makeJob(overrides));
}

export const EMPTY_STATS: RunStats = {
  collected: 0,
  duplicates: 0,
  alreadySent: 0,
  excluded: 0,
  ineligible: 0,
  belowThreshold: 0,
  aiDropped: 0,
};

export function countOccurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

/** Number of tag chips with exactly this label in a rendered mail. */
export function countTags(html: string, label: string): number {
  return countOccurrences(html, `>${label}</span>`);
}

/** A valid AI assessment of a junior React job. */
export function makeAssessment(overrides: Partial<AiAssessment> = {}): AiAssessment {
  return {
    model: 'gemini-3.1-flash-lite',
    relevance: 8,
    seniority: 'junior_ok',
    seniorityEvidence: null,
    yearsRequired: null,
    language: 'english_ok',
    employerType: 'direct_employer',
    stack: ['React'],
    workMode: 'hybrid',
    summary: 'Builds web interfaces in React. English is enough.',
    ...overrides,
  };
}
