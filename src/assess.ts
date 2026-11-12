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
 * Envoie les offres à la chaîne de modèles, lot par lot, puis laisse le reste sur les mots-clés.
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

  /** Modèles inutilisables pour toute l'exécution (quota du jour épuisé, clé refusée, requête rejetée). */
  const disabled = new Set<string>();
  /** Prochain instant où chaque modèle peut être appelé sans dépasser ses limites par minute. */
  const nextAllowedAt = new Map<string, number>();
  let stopped = false;

  await assessWith(0, eligible);
  return finish();

  /**
   * Confie des offres au modèle `index` de la chaîne, par lots à sa taille. Un lot que ce modèle
   * ne peut pas traiter (429, 503, délai) descend seul au modèle suivant : le lot d'après repart
   * du modèle courant. Au bout de la chaîne, les offres restent sur les mots-clés.
   */
  async function assessWith(index: number, toAssess: LlmSafeJob<ScoredJob>[]): Promise<void> {
    const model = config.models[index];
    if (!model) return;
    if (disabled.has(model.id)) return assessWith(index + 1, toAssess);

    for (const batch of chunk(toAssess, model.batchSize)) {
      if (stopped) return;
      const handled = disabled.has(model.id) ? false : await callModel(model, batch, index === config.models.length - 1);
      if (!handled && !stopped) await assessWith(index + 1, batch);
    }
  }

  /** Un lot sur un modèle. Renvoie false si le lot doit descendre au modèle suivant. */
  async function callModel(model: AiModelConfig, batch: LlmSafeJob<ScoredJob>[], isLast: boolean): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      const stop = outOfBudget();
      if (stop) {
        if (!stopped) report.notes.push(`${stop} : le reste des offres reste sur les mots-clés`);
        stopped = true;
        return false;
      }
      // Respect des limites par minute du niveau gratuit (requêtes et jetons).
      const allowedAt = nextAllowedAt.get(model.id) ?? 0;
      if (now() < allowedAt) await sleep(allowedAt - now());

      // Second verrou, au plus près de l'envoi.
      assertLlmAllowed(batch);
      const prompt = buildBatchPrompt(batch, model.maxDescriptionChars);
      // Estimation à 3 caractères par jeton, remplacée par le compte de l'API quand elle répond.
      const estimatedTokens = Math.ceil((prompt.system.length + prompt.input.length) / 3);
      const startedAt = now();
      report.requests++;
      const result = await client.generate({
        model: model.id,
        system: prompt.system,
        input: prompt.input,
        thinkingLevel: model.thinkingLevel,
        temperature: model.temperature,
        timeoutMs: config.requestTimeoutMs,
      });

      const tokens = (result.ok ? result.totalTokens : null) ?? estimatedTokens;
      const pause = Math.max(60_000 / model.requestsPerMinute, (tokens / model.tokensPerMinute) * 60_000) / config.rateLimitMargin;
      nextAllowedAt.set(model.id, startedAt + pause);

      if (result.ok) {
        const { valid, rejected } = parseAssessments(result.text, [...prompt.ids.keys()], model.id);
        for (const [shortId, assessment] of valid) assessments.set(prompt.ids.get(shortId)!, assessment);
        report.byModel[model.id] = (report.byModel[model.id] ?? 0) + valid.size;
        // Une réponse hors schéma ou incohérente laisse les offres concernées sur les mots-clés, sans nouvel essai.
        if (rejected.length > 0) report.notes.push(`${model.id} : ${rejected.length} réponse(s) écartée(s) (${[...new Set(rejected.map((r) => r.replace(/^o\d+ : /, '')))].join(', ')})`);
        return true;
      }

      if (result.kind === 'batch') {
        report.notes.push(`${model.id} : ${result.reason}, ${batch.length} offres sur les mots-clés`);
        return true;
      }
      if (result.kind === 'model') {
        disabled.add(model.id);
        report.notes.push(`${model.id} : ${result.reason}, modèle écarté pour cette exécution`);
        return false;
      }
      // Surcharge ou limite par minute. S'il reste un modèle, le lot y descend tout de suite ;
      // sinon on attend ce que demande l'API et on retente.
      if (isLast && attempt < config.lastModelRetries) {
        const wait = Math.min(result.retryAfterMs ?? 5_000 * 2 ** attempt, config.maxRetryWaitMs);
        report.notes.push(`${model.id} : ${result.reason}, nouvel essai après ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      report.notes.push(`${model.id} : ${result.reason}, lot de ${batch.length} offres ${isLast ? 'laissé sur les mots-clés' : 'confié au modèle suivant'}`);
      return false;
    }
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
