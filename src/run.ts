/** Daily pipeline: collect, score, deduplicate, drop jobs already sent, assess with AI, deliver. */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { assessJobs } from './ai/assess.js';
import { applyAssessment } from './ai/classify.js';
import { GeminiClient } from './ai/gemini.js';
import type { RunOptions } from './cli.js';
import { collectJobs } from './collect.js';
import { dedupeJobs } from './dedupe.js';
import { renderMail, type OutgoingMail } from './mail/render.js';
import { sendMail } from './mail/send.js';
import { printRun } from './report.js';
import { compareByRelevance, scoreJob } from './score.js';
import { isSeen, loadSeen, saveSeen, updateSeen, type Seen } from './seen.js';
import { sources } from './sources/index.js';
import type { AiReport, Job, RunStats, ScoredJob, SourceReport } from './types.js';

export interface Selection {
  /** Jobs never sent before, kept or not. */
  fresh: ScoredJob[];
  /** Jobs kept by keywords: they, and only they, are sent to the AI. */
  candidates: ScoredJob[];
  stats: RunStats;
}

export interface Assessment {
  kept: ScoredJob[];
  /** Rated too low by the AI: not in the mail, but recorded in seen.json so they are not rated daily. */
  dropped: ScoredJob[];
  report: AiReport;
}

interface Delivery {
  options: RunOptions;
  mail: OutgoingMail;
  reports: SourceReport[];
  assessment: Assessment;
  seen: Seen;
  now: Date;
}

const OUT_DIR = 'out';
const DRY_RUN_MAIL = `${OUT_DIR}/mail.html`;
const DRY_RUN_JOBS = `${OUT_DIR}/jobs.json`;

/**
 * Scores before deduplication, so that the best-scored job wins on the same link. With
 * `ignoreSeen`, jobs already sent come back, but seen.json still keeps its entries.
 */
export function selectCandidates(collected: Job[], seen: Seen, ignoreSeen: boolean): Selection {
  const { jobs: unique, duplicates } = dedupeJobs(collected.map(scoreJob), (job) => job.score);
  const fresh = ignoreSeen ? unique : unique.filter((job) => !isSeen(seen, job));
  const candidates = fresh.filter((job) => job.block !== null);
  const excluded = fresh.filter((job) => job.excluded).length;
  const ineligible = fresh.filter((job) => !job.excluded && !job.eligible).length;
  const belowThreshold = fresh.length - candidates.length - excluded - ineligible;
  const alreadySent = unique.length - fresh.length;
  const stats = {
    collected: collected.length,
    duplicates,
    alreadySent,
    excluded,
    ineligible,
    belowThreshold,
    aiDropped: 0,
  };
  return { fresh, candidates, stats };
}

/** The AI never blocks the mail: without key, quota or valid answer, a job keeps its keyword block. */
export async function assessCandidates(candidates: ScoredJob[]): Promise<Assessment> {
  const apiKey = process.env.GEMINI_API_KEY;
  const { assessments, report } = await assessJobs(candidates, {
    client: apiKey ? new GeminiClient(apiKey) : null,
  });
  const assessed = candidates.map((job) => applyAssessment(job, assessments.get(job.id)));
  const kept = assessed.filter((job) => job.block !== null).sort(compareByRelevance);
  const dropped = assessed.filter((job) => job.block === null);
  return { kept, dropped, report };
}

const DRY_RUN_FIELDS = [
  'id',
  'title',
  'company',
  'area',
  'block',
  'score',
  'reasons',
  'aiRating',
  'aiCapReasons',
  'topExclusions',
  'ai',
] as const satisfies ReadonlyArray<keyof ScoredJob>;

function toDryRunRow(job: ScoredJob): Partial<ScoredJob> {
  return Object.fromEntries(DRY_RUN_FIELDS.map((field) => [field, job[field]]));
}

async function writeDryRun({ mail, assessment }: Delivery): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(DRY_RUN_MAIL, mail.html);
  const rows = [...assessment.kept, ...assessment.dropped].map(toDryRunRow);
  await writeFile(DRY_RUN_JOBS, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(
    `Dry run: mail written to ${DRY_RUN_MAIL}, jobs to ${DRY_RUN_JOBS}; nothing sent, seen.json unchanged.`,
  );
}

async function sendTestMail({ mail }: Delivery): Promise<void> {
  const result = await sendMail({ ...mail, subject: `[TEST] ${mail.subject}` });
  if (result.sent) {
    console.log('Test mail sent; seen.json unchanged.');
    return;
  }
  console.error(`Test mail failed: ${result.reason}`);
  process.exitCode = 1;
}

/** Read by the workflow: the step that commits seen.json only runs after a successful sending. */
async function signalMailSent(): Promise<void> {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'mail_sent=true\n');
}

/**
 * No mail when nothing is new and no source failed. seen.json is only updated once the mail is
 * sent, so that jobs of a failed sending are offered again the next day.
 */
async function sendDigest({ mail, reports, assessment, seen, now }: Delivery): Promise<void> {
  const { kept, dropped } = assessment;
  if (kept.length === 0 && !reports.some((report) => report.status === 'error')) {
    console.log('No new job kept: no mail sent.');
    return;
  }
  const result = await sendMail(mail);
  if (!result.sent) {
    console.error(`Mail not sent: ${result.reason}. seen.json unchanged.`);
    process.exitCode = 1;
    return;
  }
  await saveSeen(updateSeen(seen, [...kept, ...dropped], now));
  const extra = dropped.length > 0 ? `, plus ${dropped.length} dropped by the AI` : '';
  console.log(`Mail sent; ${kept.length} jobs added to seen.json${extra}.`);
  await signalMailSent();
}

function deliver(delivery: Delivery): Promise<void> {
  if (delivery.options.dryRun) return writeDryRun(delivery);
  if (delivery.options.sendTest) return sendTestMail(delivery);
  return sendDigest(delivery);
}

interface Evaluation {
  reports: SourceReport[];
  seen: Seen;
  selection: Selection;
  assessment: Assessment;
  stats: RunStats;
}

async function evaluate(options: RunOptions): Promise<Evaluation> {
  const context = { lookbackDays: options.lookbackDays };
  const { jobs: collected, reports } = await collectJobs(sources, context);
  const seen = await loadSeen();
  const selection = selectCandidates(collected, seen, options.ignoreSeen);
  const assessment = await assessCandidates(selection.candidates);
  const stats = { ...selection.stats, aiDropped: assessment.dropped.length };
  return { reports, seen, selection, assessment, stats };
}

/** The run fails when no source answered, even if some were simply skipped. */
export async function runPipeline(options: RunOptions): Promise<void> {
  const { reports, seen, selection, assessment, stats } = await evaluate(options);
  const { kept, report: ai } = assessment;
  printRun({ reports, stats, fresh: selection.fresh, kept, ai });
  if (!reports.some((report) => report.status === 'ok')) process.exitCode = 1;
  const now = new Date();
  const mail = renderMail({ date: now, jobs: kept, sources: reports, stats, ai });
  console.log(`\nMail subject: ${mail.subject}`);
  await deliver({ options, mail, reports, assessment, seen, now });
}
