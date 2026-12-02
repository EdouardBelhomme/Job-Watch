/** Collection: calls every active source in parallel, each one isolated by Promise.allSettled. */
import { toErrorMessage } from './lib/errors.js';
import { cleanUrl } from './lib/url.js';
import type { FetchContext, Job, JobSource, SourceReport } from './types.js';

export interface Collection {
  jobs: Job[];
  reports: SourceReport[];
}

/** Links lose tracking parameters and form suffixes, whatever the source. */
function settle(source: JobSource, result: PromiseSettledResult<Job[]>, jobs: Job[]): SourceReport {
  const common = {
    name: source.name,
    warnings: source.warnings?.() ?? [],
    apiCalls: source.apiCalls?.(),
  };
  if (result.status === 'rejected') {
    console.error(`[${source.name}] failed:`, result.reason);
    return { ...common, status: 'error', error: toErrorMessage(result.reason) };
  }
  jobs.push(...result.value.map((job) => ({ ...job, url: cleanUrl(job.url) })));
  return { ...common, status: 'ok', jobs: result.value.length };
}

/** A disabled or unconfigured source is not called at all; a failing one never blocks the others. */
export async function collectJobs(
  sources: JobSource[],
  context: FetchContext,
): Promise<Collection> {
  const skips = sources.map((source) => source.skip?.() ?? null);
  const active = sources.filter((_, index) => skips[index] === null);
  const results = await Promise.allSettled(active.map((source) => source.fetchJobs(context)));
  const jobs: Job[] = [];
  const reports = sources.map((source, index): SourceReport => {
    const skip = skips[index];
    if (skip) return { name: source.name, warnings: [], status: 'skipped', skip };
    return settle(source, results[active.indexOf(source)]!, jobs);
  });
  return { jobs, reports };
}
