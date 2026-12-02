/** Domain types shared by the whole pipeline: jobs, sources, AI assessments and run reports. */
import type { EmployerType, LanguageRequirement, Seniority, WorkMode } from './ai/schema.js';

export type SourceName = 'france-travail' | 'jobtech' | 'jobtech-links' | 'ats';

export type Area = 'bordeaux' | 'stockholm';

/** Common format of every source: the rest of the pipeline only knows this type. */
export interface Job {
  /** Stable unique id: `${source}:${sourceId}`. */
  id: string;
  source: SourceName;
  sourceId: string;
  /** Ids (`source:id`) of the same ad in other sources, when the source knows them. */
  alsoKnownAs?: string[];
  /** Other titles the same ad was published under, collected when duplicates are merged. */
  otherTitles?: string[];
  area: Area;
  title: string;
  company: string | null;
  /** Human-readable location, as given by the source. */
  location: string;
  /** Plain text of the ad, without HTML. */
  description: string;
  /** Link to the ad: the employer's own page when available, else the platform's. */
  url: string;
  /** ISO 8601 publication date, or null when unknown. */
  publishedAt: string | null;
  /** Contract label as given by the source ("Tills vidare", "FullTime"…). */
  contractType: string | null;
  salary: string | null;
  /**
   * Whether the job may be sent to an AI model. Set by each source from src/policy.ts and
   * checked again by src/ai/guard.ts before any request.
   */
  llmAllowed: boolean;
}

export interface FetchContext {
  /** Number of days to look back; the overlap between two runs is absorbed by seen.json. */
  lookbackDays: number;
}

/** A source deliberately not called for this run: not an error. */
export interface SourceSkip {
  kind: 'pending-access' | 'not-configured';
  reason: string;
}

export interface ApiCalls {
  used: number;
  max: number;
}

/** State of one source after a run, shown in the console summary and the mail footer. */
export type SourceReport = {
  name: SourceName;
  warnings: string[];
  apiCalls?: ApiCalls;
} & (
  | { status: 'ok'; jobs: number }
  | { status: 'skipped'; skip: SourceSkip }
  | { status: 'error'; error: string }
);

export interface JobSource {
  name: SourceName;
  /** Non-null when the source must not be called for this run. Makes no network call. */
  skip?(): SourceSkip | null;
  /** API calls used by the last run, for sources with a quota. */
  apiCalls?(): ApiCalls;
  /** Partial failures of the last run (unreachable career site, unknown format…). */
  warnings?(): string[];
  /** Must throw on failure: the collector isolates every source with Promise.allSettled. */
  fetchJobs(context: FetchContext): Promise<Job[]>;
}

/** Assessment of one job by the AI, after validation by src/ai/parse.ts. */
export interface AiAssessment {
  /** Model that produced the assessment. */
  model: string;
  /** Fit with the candidate's profile, from 0 to 10, as returned by the model (before caps). */
  relevance: number;
  /** Seniority kept: the model's answer only when its quote was found in the ad. */
  seniority: Seniority;
  /** Exact quote from the ad that supports the seniority, verified against the text sent. */
  seniorityEvidence: string | null;
  /** Seniority claimed by the model when it was reset to `unspecified` for lack of evidence. */
  unprovenSeniority?: Exclude<Seniority, 'unspecified'>;
  yearsRequired: number | null;
  language: LanguageRequirement;
  employerType: EmployerType;
  stack: string[];
  workMode: WorkMode;
  /**
   * Two sentences, in English for Stockholm and in French for Bordeaux. Null when nothing is left
   * once an unproven seniority claim has been removed.
   */
  summary: string | null;
  /** Title translated into English (Stockholm jobs only), when it differs from the original. */
  translatedTitle?: string;
}

/** Outcome of the AI stage for one run, shown in the console summary and the mail footer. */
export interface AiReport {
  /** Jobs assessed, per model. */
  byModel: Record<string, number>;
  /** Jobs left on the keyword score. */
  keywordOnly: number;
  /** Among them, jobs whose source forbids sending them to an AI. */
  forbidden: number;
  /** HTTP requests sent, retries included. */
  requests: number;
  /** Incidents: rate limits, disabled models, rejected answers, budget reached… */
  notes: string[];
}

/** Section of the digest mail. */
export type Block = 'top' | 'review' | 'borderline';

/** Information labels found by keywords, shown in the mail without changing the score. */
export type Flag = 'swedish-required' | 'full-remote' | 'hybrid' | 'consultancy';

/** Why the AI rating was capped, from the AI's own assessment. */
export type CapReason = 'swedish-required' | 'senior' | 'years-required';

/** Keyword signals that keep an AI-rated job out of the top block. */
export type TopExclusion = 'senior' | 'swedish-required';

export interface ScoredJob extends Job {
  score: number;
  /** Rules that fired, shown in the mail to explain the score. */
  reasons: string[];
  /** Stack and level tags of the rules applied ("TypeScript", "junior"…). */
  tags: string[];
  flags: Flag[];
  /** Off-topic title (sales, internship, apprenticeship…). */
  excluded: boolean;
  /** Senior, lead or architect title according to keywords. */
  seniorTitle: boolean;
  /** At least one entry rule fired: stack or developer title. */
  eligible: boolean;
  /** Mail section, or null when the job is not sent. Set by keywords, then by the AI rating. */
  block: Block | null;
  /** AI assessment, when the AI answered for this job. */
  ai?: AiAssessment;
  /** Final AI rating after caps: it decides the block. */
  aiRating?: number;
  /** Set only when the rating was actually lowered. */
  aiCapReasons?: CapReason[];
  /** Set only when the job was moved out of the top block. */
  topExclusions?: TopExclusion[];
}

/** Counts of one run, from collection to delivery. */
export interface RunStats {
  collected: number;
  duplicates: number;
  alreadySent: number;
  excluded: number;
  ineligible: number;
  belowThreshold: number;
  /** Jobs rated below the sending threshold by the AI: not sent, but recorded in seen.json. */
  aiDropped: number;
}
