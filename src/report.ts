/** Console output of a run: the jobs kept, then a summary per source, area, block and AI model. */
import { aiConfig } from '../config/ai.js';
import { sourcePolicies } from './policy.js';
import type { AiReport, Area, Block, RunStats, ScoredJob, SourceReport } from './types.js';

export interface RunSummary {
  reports: SourceReport[];
  stats: RunStats;
  /** Jobs never sent before, kept or not. */
  fresh: ScoredJob[];
  kept: ScoredJob[];
  ai: AiReport;
}

const PRINTED_JOBS = 40;
const AREAS: Area[] = ['bordeaux', 'stockholm'];

function describeSource(report: SourceReport): string {
  switch (report.status) {
    case 'ok':
      return `${report.jobs} jobs`;
    case 'skipped':
      return `${report.skip.kind === 'pending-access' ? 'pending access' : 'skipped'} — ${report.skip.reason}`;
    case 'error':
      return `ERROR — ${report.error}`;
  }
}

function describeAi(report: AiReport): string[] {
  const parts = Object.entries(report.byModel)
    .filter(([, count]) => count > 0)
    .map(([model, count]) => `${model} (${count} jobs)`);
  if (report.keywordOnly > 0) {
    const forbidden =
      report.forbidden > 0
        ? `, ${report.forbidden} of them forbidden to the AI by their source`
        : '';
    parts.push(`keyword fallback (${report.keywordOnly} jobs${forbidden})`);
  }
  const head = parts.length > 0 ? parts.join(', ') : 'no job to assess';
  return [
    `AI: ${head}; ${report.requests} request(s).`,
    ...report.notes.map((note) => `  ${note}`),
  ];
}

/** In CI, details of jobs from some sources must not end up in the logs, which GitHub keeps. */
function printJob(job: ScoredJob, inCi: boolean): void {
  const score = String(job.score).padStart(3);
  if (inCi && !sourcePolicies[job.source].contentInCiLogs) {
    console.log(`${score}  [${job.area}] (${job.source} job: details not logged)`);
    return;
  }
  const rating = job.ai ? `AI ${String(job.aiRating ?? job.ai.relevance).padStart(2)}/10 ` : '';
  const flags = job.flags.length > 0 ? `  | ${job.flags.join(', ')}` : '';
  console.log(
    `${rating}${score}  [${job.area}] ${job.title} — ${job.company ?? '?'} (${job.location})`,
  );
  console.log(`     ${job.reasons.join(', ')}${flags}`);
  console.log(`     ${job.url}`);
}

function printJobs(kept: ScoredJob[]): void {
  const inCi = Boolean(process.env.GITHUB_ACTIONS);
  for (const job of kept.slice(0, PRINTED_JOBS)) printJob(job, inCi);
}

function printSources(reports: SourceReport[]): void {
  for (const report of reports) {
    console.log(`${report.name.padEnd(15)} ${describeSource(report)}`);
    if (report.apiCalls && report.status !== 'skipped') {
      console.log(`${report.name} API calls: ${report.apiCalls.used} / ${report.apiCalls.max}`);
    }
    for (const warning of report.warnings) console.log(`⚠ ${report.name}: ${warning}`);
  }
}

function printCounts({ stats, fresh, kept }: RunSummary): void {
  console.log(
    `${stats.collected} jobs collected, ${stats.duplicates} duplicates merged, ${stats.alreadySent} already sent`,
  );
  console.log(
    `${kept.length} kept (${stats.excluded} excluded by title, ${stats.ineligible} without stack or developer title, ${stats.belowThreshold} below threshold)`,
  );
  for (const area of AREAS) {
    const count = (jobs: ScoredJob[]) => jobs.filter((job) => job.area === area).length;
    console.log(`${area.padEnd(15)} ${count(fresh)} new, ${count(kept)} kept`);
  }
}

function printBlocks(kept: ScoredJob[]): void {
  const inBlock = (block: Block) => kept.filter((job) => job.block === block).length;
  console.log(
    `Blocks: ${inBlock('top')} top, ${inBlock('review')} review, ${inBlock('borderline')} borderline`,
  );
}

/** Prints the jobs kept, then the summary of the run. */
export function printRun(summary: RunSummary): void {
  printJobs(summary.kept);
  console.log('\n=== Run summary ===');
  printSources(summary.reports);
  printCounts(summary);
  for (const line of describeAi(summary.ai)) console.log(line);
  if (summary.stats.aiDropped > 0) {
    console.log(
      `${summary.stats.aiDropped} job(s) dropped by the AI (rating below ${aiConfig.thresholds.borderline})`,
    );
  }
  printBlocks(summary.kept);
}
