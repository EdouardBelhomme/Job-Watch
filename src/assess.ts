import { aiConfig, type AiModelConfig } from '../config/ai.js';
import { buildBatchPrompt } from './aiPrompt.js';
import { parseAssessments } from './aiSchema.js';
import type { LlmClient } from './gemini.js';
import { assertLlmAllowed, partitionForLlm, type LlmSafeJob } from './llm.js';
import type { AiAssessment, AiReport, Block, ScoredJob } from './types.js';

export interface AssessOptions {
  /** null : clé absente, aucun appel. */
  client: LlmClient | null;
  config?: typeof aiConfig;
  /** Remplaçables dans les tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface AssessResult {
  /** Évaluations valides, par identifiant d'offre. Une offre absente reste sur le score par mots-clés. */
  assessments: Map<string, AiAssessment>;
  report: AiReport;
}

const chunk = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/**
 * Envoie les offres au modèle principal, puis au repli, puis laisse le reste sur les mots-clés.
 * Ne lève jamais d'erreur à cause de l'IA : le mail part toujours.
 */
export async function assessJobs(jobs: readonly ScoredJob[], options: AssessOptions): Promise<AssessResult> {
  const config = options.config ?? aiConfig;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  const assessments = new Map<string, AiAssessment>();
  const report: AiReport = { byModel: {}, keywordOnly: 0, forbidden: 0, requests: 0, notes: [] };
  const finish = (): AssessResult => {
    report.keywordOnly = jobs.length - assessments.size;
    return { assessments, report };
  };

  // Les offres interdites à l'IA (France Travail) ne quittent jamais ce processus.
  const { eligible, fallback } = partitionForLlm(jobs);
  report.forbidden = fallback.length;
  if (eligible.length === 0) return finish();
  if (!options.client) {
    report.notes.push('GEMINI_API_KEY absente : aucun appel');
    return finish();
  }
  const client = options.client;

  const deadline = now() + config.maxTotalMs;
  const outOfBudget = () => {
    if (report.requests >= config.maxRequestsPerRun) return `budget de ${config.maxRequestsPerRun} requêtes atteint`;
    if (now() >= deadline) return `durée maximale de ${Math.round(config.maxTotalMs / 60_000)} min atteinte`;
    return null;
  };

  let pending: LlmSafeJob<ScoredJob>[] = eligible;
  for (const model of config.models) {
    if (pending.length === 0) break;
    pending = await runModel(model, pending);
  }
  return finish();

  /** Traite les offres avec un modèle. Renvoie celles à confier au modèle suivant (modèle indisponible). */
  async function runModel(model: AiModelConfig, toAssess: LlmSafeJob<ScoredJob>[]): Promise<LlmSafeJob<ScoredJob>[]> {
    const batches = chunk(toAssess, model.batchSize);
    let nextAllowedAt = 0;

    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b]!;
      const rest = () => batches.slice(b).flat();

      for (let attempt = 0; ; attempt++) {
        const stop = outOfBudget();
        if (stop) {
          report.notes.push(`${stop}, ${rest().length} offres sur les mots-clés`);
          return [];
        }
        // Respect des limites par minute du niveau gratuit (requêtes et jetons).
        if (now() < nextAllowedAt) await sleep(nextAllowedAt - now());

        // Second verrou, au plus près de l'envoi.
        assertLlmAllowed(batch);
        const prompt = buildBatchPrompt(batch, model.maxDescriptionChars);
        const startedAt = now();
        report.requests++;
        const result = await client.generate({ model: model.id, system: prompt.system, input: prompt.input, thinkingLevel: model.thinkingLevel, timeoutMs: config.requestTimeoutMs });

        if (result.ok) {
          // Estimation à 3 caractères par jeton quand l'API ne renvoie pas le compte.
          const tokens = result.totalTokens ?? Math.ceil((prompt.system.length + prompt.input.length) / 3);
          const pause = Math.max(60_000 / model.requestsPerMinute, (tokens / model.tokensPerMinute) * 60_000);
          nextAllowedAt = startedAt + pause;

          const { valid, rejected } = parseAssessments(result.text, [...prompt.ids.keys()], model.id);
          for (const [shortId, assessment] of valid) assessments.set(prompt.ids.get(shortId)!, assessment);
          report.byModel[model.id] = (report.byModel[model.id] ?? 0) + valid.size;
          // Une réponse hors schéma ou incohérente laisse les offres concernées sur les mots-clés, sans nouvel essai.
          if (rejected.length > 0) report.notes.push(`${model.id} : ${rejected.length} réponse(s) écartée(s) (${[...new Set(rejected.map((r) => r.replace(/^o\d+ : /, '')))].join(', ')})`);
          break;
        }

        if (result.kind === 'batch') {
          report.notes.push(`${model.id} : ${result.reason}, ${batch.length} offres sur les mots-clés`);
          break;
        }
        if (result.kind === 'retry' && attempt < config.retries) {
          const wait = Math.min(result.retryAfterMs ?? 5_000 * 2 ** attempt, config.maxRetryWaitMs);
          report.notes.push(`${model.id} : ${result.reason}, nouvel essai après ${Math.round(wait / 1000)} s`);
          await sleep(wait);
          continue;
        }
        report.notes.push(`${model.id} : ${result.reason}, modèle abandonné pour cette exécution`);
        return rest();
      }
    }
    return [];
  }
}

function aiBlock(pertinence: number, thresholds = aiConfig.thresholds): Block | null {
  if (pertinence >= thresholds.top) return 'top';
  if (pertinence >= thresholds.aRegarder) return 'aRegarder';
  if (pertinence >= thresholds.limite) return 'limite';
  return null;
}

/**
 * Quand l'IA a répondu, sa pertinence décide du bloc. Une offre senior ou exigeant le suédois
 * courant ne va jamais dans « À voir en premier », que le signal vienne de l'IA ou des mots-clés.
 * Sans évaluation, l'offre garde son bloc par mots-clés.
 */
export function applyAssessment(job: ScoredJob, assessment: AiAssessment | undefined, thresholds = aiConfig.thresholds): ScoredJob {
  if (!assessment) return job;
  let block = aiBlock(assessment.pertinence, thresholds);
  const senior = assessment.niveau === 'senior' || job.seniorTitle;
  const swedish = assessment.langue === 'suedois_requis' || job.flags.includes('suédois requis');
  const capped = block === 'top' && (senior || swedish);
  if (capped) block = 'aRegarder';
  return { ...job, ai: assessment, block, ...(capped ? { aiCapReason: [senior ? 'senior' : null, swedish ? 'suédois requis' : null].filter(Boolean).join(', ') } : {}) };
}
