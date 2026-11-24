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
  /** Requêtes émises dans la dernière minute, par modèle : instant d'envoi et jetons d'entrée. */
  const recent = new Map<string, Array<{ at: number; tokens: number }>>();

  /**
   * Attend que la prochaine requête tienne dans les limites par minute du modèle, marge comprise :
   * nombre de requêtes et jetons d'entrée sur les 60 dernières secondes, en comptant la requête
   * à envoyer elle-même (son estimation, pas la taille de la précédente).
   */
  async function waitForRateLimit(model: AiModelConfig, tokens: number): Promise<void> {
    const maxRequests = Math.max(1, Math.floor(model.requestsPerMinute * config.rateLimitMargin));
    const maxTokens = model.tokensPerMinute * config.rateLimitMargin;
    for (;;) {
      const window = (recent.get(model.id) ?? []).filter((entry) => now() - entry.at < 60_000);
      recent.set(model.id, window);
      const used = window.reduce((sum, entry) => sum + entry.tokens, 0);
      // Une requête plus grosse que la limite à elle seule part quand la minute est vide.
      if (window.length === 0 || (window.length < maxRequests && used + tokens <= maxTokens)) return;
      const before = now();
      await sleep(Math.max(1, window[0]!.at + 60_000 - before));
      // Horloge figée (tests sans gestion du temps) : attendre ne changerait rien.
      if (now() === before) return;
    }
  }
  let stopped = false;
  /** Requêtes émises, par modèle. */
  const requestsByModel = new Map<string, number>();
  /** Lots refusés d'affilée, par modèle. */
  const failedBatches = new Map<string, number>();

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
      // Modèle lent ou limité : on ne l'essaie pas s'il a atteint son plafond de requêtes ou si son
      // délai d'appel dépasse le temps restant ; les lots passent aux modèles suivants.
      const timeoutMs = model.timeoutMs ?? config.requestTimeoutMs;
      const capped = model.maxRequestsPerRun !== undefined && (requestsByModel.get(model.id) ?? 0) >= model.maxRequestsPerRun;
      const tooSlow = !isLast && deadline - now() < timeoutMs;
      if (capped || tooSlow) {
        disabled.add(model.id);
        report.notes.push(`${model.id} : ${capped ? `plafond de ${model.maxRequestsPerRun} requêtes atteint` : 'délai d’appel supérieur au temps restant'}, modèle écarté pour la suite`);
        return false;
      }
      // Second verrou, au plus près de l'envoi.
      assertLlmAllowed(batch);
      const prompt = buildBatchPrompt(batch, model.maxDescriptionChars);
      // Jetons d'entrée estimés à 3 caractères par jeton (prudent), remplacés par le compte de l'API.
      const estimatedTokens = Math.ceil((prompt.system.length + prompt.input.length) / 3);
      // Respect des limites par minute du niveau gratuit (requêtes et jetons d'entrée).
      await waitForRateLimit(model, estimatedTokens);
      const startedAt = now();
      const entry = { at: startedAt, tokens: estimatedTokens };
      recent.get(model.id)!.push(entry);
      report.requests++;
      requestsByModel.set(model.id, (requestsByModel.get(model.id) ?? 0) + 1);
      const result = await client.generate({
        model: model.id,
        system: prompt.system,
        input: prompt.input,
        thinkingLevel: model.thinkingLevel,
        temperature: model.temperature,
        timeoutMs,
      });

      // Une requête refusée compte aussi : AI Studio montre des requêtes en échec décomptées.
      if (result.ok && result.inputTokens) entry.tokens = result.inputTokens;

      if (result.ok) {
        const { valid, rejected } = parseAssessments(result.text, prompt.sentTexts, model.id);
        for (const [shortId, assessment] of valid) assessments.set(prompt.ids.get(shortId)!, assessment);
        report.byModel[model.id] = (report.byModel[model.id] ?? 0) + valid.size;
        // Une réponse hors schéma ou incohérente laisse les offres concernées sur les mots-clés, sans nouvel essai.
        if (rejected.length > 0) report.notes.push(`${model.id} : ${rejected.length} réponse(s) écartée(s) (${[...new Set(rejected.map((r) => r.replace(/^o\d+ : /, '')))].join(', ')})`);
        failedBatches.set(model.id, 0);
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
      const failures = (failedBatches.get(model.id) ?? 0) + 1;
      failedBatches.set(model.id, failures);
      if (failures >= config.maxFailedBatchesPerModel) {
        disabled.add(model.id);
        report.notes.push(`${model.id} : ${failures} lots refusés d'affilée, modèle écarté pour cette exécution`);
      }
      return false;
    }
  }
}

function aiBlock(note: number, thresholds = aiConfig.thresholds): Block | null {
  if (note >= thresholds.top) return 'top';
  if (note >= thresholds.aRegarder) return 'aRegarder';
  if (note >= thresholds.limite) return 'limite';
  return null;
}

/** Raison de plafonner la note de l'IA, d'après sa propre fiche ; null s'il n'y en a pas. */
function capReason(ai: AiAssessment, cap = aiConfig.cap): string | null {
  const reasons = [
    ai.langue === 'suedois_requis' ? 'suédois requis' : null,
    ai.niveau === 'senior' ? 'senior' : null,
    ai.anneesExperience !== null && ai.anneesExperience >= cap.minYears ? `${ai.anneesExperience} ans exigés` : null,
  ].filter(Boolean);
  return reasons.length > 0 ? reasons.join(', ') : null;
}

/**
 * Quand l'IA a répondu, sa note décide du bloc, après deux garde-fous appliqués ici, pas par le modèle :
 *  - la note est plafonnée (`aiConfig.cap`) si la fiche dit « suédois requis », « senior » ou
 *    au moins 3 ans d'expérience exigés ;
 *  - une offre que les mots-clés voient senior ou exigeant le suédois courant ne va pas dans
 *    « À voir en premier », même si l'IA ne le relève pas.
 * Sous `thresholds.limite`, le bloc est null : l'offre n'est pas envoyée. Sans évaluation,
 * l'offre garde son bloc par mots-clés.
 */
export function applyAssessment(job: ScoredJob, assessment: AiAssessment | undefined, config: Pick<typeof aiConfig, 'thresholds' | 'cap'> = aiConfig): ScoredJob {
  if (!assessment) return job;

  const reason = capReason(assessment, config.cap);
  const capped = reason !== null && assessment.pertinence > config.cap.maxNote;
  const aiNote = capped ? config.cap.maxNote : assessment.pertinence;

  let block = aiBlock(aiNote, config.thresholds);
  const keywordSignals = [job.seniorTitle ? 'senior' : null, job.flags.includes('suédois requis') ? 'suédois requis' : null].filter(Boolean);
  const keptOutOfTop = block === 'top' && keywordSignals.length > 0;
  if (keptOutOfTop) block = 'aRegarder';

  return {
    ...job,
    ai: assessment,
    aiNote,
    block,
    ...(capped ? { aiCapReason: reason } : {}),
    ...(keptOutOfTop ? { aiTopExclusion: keywordSignals.join(', ') } : {}),
  };
}
