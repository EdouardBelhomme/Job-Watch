/**
 * Safeguard of the AI stage. The prompt builder only accepts `LlmSafeJob[]`, a type that can only
 * be obtained through `partitionForLlm`, and `assertLlmAllowed` runs again right before every
 * request. Refused jobs keep their keyword score and a description excerpt.
 */
import { sourcePolicies } from '../policy.js';
import type { Job } from '../types.js';

declare const llmSafe: unique symbol;

/** A job that went through `partitionForLlm`. */
export type LlmSafeJob<T extends Job = Job> = T & { readonly [llmSafe]: true };

export interface LlmPartition<T extends Job> {
  eligible: LlmSafeJob<T>[];
  fallback: T[];
}

export class LlmForbiddenError extends Error {
  constructor(job: Pick<Job, 'id' | 'source'>) {
    super(`Job ${job.id} (source ${job.source}): sending it to an AI model is forbidden`);
  }
}

/**
 * Two independent locks: the flag carried by the job and the rule of its source. A France
 * Travail job whose flag was set to true by mistake is still refused.
 */
export function isLlmAllowed(job: Pick<Job, 'source' | 'llmAllowed'>): boolean {
  return job.llmAllowed === true && sourcePolicies[job.source]?.llmAllowed === true;
}

/** Runs on every batch right before the model call; throws at the first forbidden job. */
export function assertLlmAllowed<T extends Job>(
  jobs: readonly T[],
): asserts jobs is readonly LlmSafeJob<T>[] {
  for (const job of jobs) {
    if (!isLlmAllowed(job)) throw new LlmForbiddenError(job);
  }
}

/** Splits jobs between those that may be sent to a model and those left on keywords. */
export function partitionForLlm<T extends Job>(jobs: readonly T[]): LlmPartition<T> {
  const partition: LlmPartition<T> = { eligible: [], fallback: [] };
  for (const job of jobs) {
    if (isLlmAllowed(job)) partition.eligible.push(job as LlmSafeJob<T>);
    else partition.fallback.push(job);
  }
  return partition;
}
