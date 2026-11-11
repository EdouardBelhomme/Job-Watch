import { sourcePolicies } from './policy.js';
import type { Job } from './types.js';

/**
 * Garde-fou de l'étage IA (Gemini, soirée 4).
 *
 * Le futur client Gemini ne doit accepter que des `LlmSafeJob[]`. Ce type ne s'obtient
 * que par `partitionForLlm`, et `assertLlmAllowed` doit être rappelé juste avant l'envoi
 * de chaque lot. Les offres refusées suivent le repli déjà prévu : score par mots-clés
 * + extrait de la description.
 */

declare const llmSafe: unique symbol;
export type LlmSafeJob<T extends Job = Job> = T & { readonly [llmSafe]: true };

export class LlmForbiddenError extends Error {
  constructor(job: Pick<Job, 'id' | 'source'>) {
    super(`Offre ${job.id} (source ${job.source}) : transmission à un modèle d'IA interdite`);
  }
}

/**
 * Deux verrous indépendants : l'indicateur porté par l'offre ET la règle de sa source.
 * Une offre France Travail dont l'indicateur serait passé à `true` par erreur reste refusée.
 */
export function isLlmAllowed(job: Pick<Job, 'source' | 'llmAllowed'>): boolean {
  return job.llmAllowed === true && sourcePolicies[job.source]?.llmAllowed === true;
}

/** À appeler sur chaque lot juste avant l'appel au modèle. Lève une erreur à la première offre interdite. */
export function assertLlmAllowed<T extends Job>(jobs: readonly T[]): asserts jobs is readonly LlmSafeJob<T>[] {
  for (const job of jobs) {
    if (!isLlmAllowed(job)) throw new LlmForbiddenError(job);
  }
}

/** Sépare les offres envoyables au modèle de celles qui restent sur le repli sans IA. */
export function partitionForLlm<T extends Job>(jobs: readonly T[]): { eligible: LlmSafeJob<T>[]; fallback: T[] } {
  const eligible: LlmSafeJob<T>[] = [];
  const fallback: T[] = [];
  for (const job of jobs) {
    if (isLlmAllowed(job)) eligible.push(job as LlmSafeJob<T>);
    else fallback.push(job);
  }
  return { eligible, fallback };
}
