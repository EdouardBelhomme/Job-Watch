/**
 * AI stage: sends jobs to the chain of models batch by batch. A batch that a model cannot handle
 * (429, 503, timeout) goes down to the next model on its own, and the next batch starts again
 * from the current model. At the end of the chain, jobs keep their keyword score. Never throws
 * because of the AI: the mail always leaves.
 */
import { aiConfig, type AiConfig, type AiModelConfig } from '../../config/ai.js';
import type { AiAssessment, AiReport, ScoredJob } from '../types.js';
import type { LlmClient, LlmResult } from './gemini.js';
import { assertLlmAllowed, partitionForLlm, type LlmSafeJob } from './guard.js';
import { parseAssessments } from './parse.js';
import { buildBatchPrompt, type BatchPrompt } from './prompt.js';
import { RateLimiter } from './rateLimiter.js';

export interface AssessOptions {
  /** Null when the API key is missing: no call is made. */
  client: LlmClient | null;
  config?: AiConfig;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface AssessResult {
  /** Valid assessments by job id; a missing job keeps its keyword score. */
  assessments: Map<string, AiAssessment>;
  report: AiReport;
}

type Batch = LlmSafeJob<ScoredJob>[];

type FailedLlmResult = Extract<LlmResult, { ok: false }>;

/** Input tokens are estimated at 3 characters per token (cautious), then replaced by the API count. */
const CHARS_PER_TOKEN = 3;
const BASE_RETRY_WAIT_MS = 5_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

function summarizeRejections(rejected: string[]): string {
  return [...new Set(rejected.map((reason) => reason.replace(/^j\d+: /, '')))].join(', ');
}

interface ChainContext {
  client: LlmClient;
  config: AiConfig;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

class ModelChain {
  readonly assessments = new Map<string, AiAssessment>();
  private readonly client: LlmClient;
  private readonly config: AiConfig;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly disabled = new Set<string>();
  private readonly requestsByModel = new Map<string, number>();
  private readonly failedBatches = new Map<string, number>();
  private readonly rateLimiter: RateLimiter;
  private readonly deadline: number;
  private stopped = false;

  constructor(
    context: ChainContext,
    private readonly report: AiReport,
  ) {
    this.client = context.client;
    this.config = context.config;
    this.sleep = context.sleep;
    this.now = context.now;
    this.deadline = context.now() + context.config.maxTotalMs;
    this.rateLimiter = new RateLimiter(context.config.rateLimitMargin, context.sleep, context.now);
  }

  async assess(jobs: Batch): Promise<void> {
    await this.assessWith(0, jobs);
  }

  /** Hands jobs to the model at `index`, in batches of its size. */
  private async assessWith(index: number, jobs: Batch): Promise<void> {
    const model = this.config.models[index];
    if (!model) return;
    if (this.disabled.has(model.id)) return this.assessWith(index + 1, jobs);
    const isLast = index === this.config.models.length - 1;
    for (const batch of chunk(jobs, model.batchSize)) {
      if (this.stopped) return;
      const handled = !this.disabled.has(model.id) && (await this.callModel(model, batch, isLast));
      if (!handled && !this.stopped) await this.assessWith(index + 1, batch);
    }
  }

  /** One batch on one model. Returns false when the batch must go down to the next model. */
  private async callModel(model: AiModelConfig, batch: Batch, isLast: boolean): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      if (this.isOutOfBudget()) return false;
      const timeoutMs = model.timeoutMs ?? this.config.requestTimeoutMs;
      if (this.isUnavailable(model, timeoutMs, isLast)) return false;
      const { prompt, result } = await this.send(model, batch, timeoutMs);
      if (result.ok) return this.accept(model, prompt, result.text);
      if (result.kind === 'batch') return this.dropBatch(model, batch, result.reason);
      if (result.kind === 'model') return this.disable(model, result.reason);
      if (isLast && attempt < this.config.lastModelRetries) {
        await this.waitBeforeRetry(model, result, attempt);
        continue;
      }
      return this.refuse(model, batch, result.reason, isLast);
    }
  }

  private isOutOfBudget(): boolean {
    const reason = this.budgetExhaustion();
    if (!reason) return false;
    if (!this.stopped) this.report.notes.push(`${reason}: the remaining jobs stay on keywords`);
    this.stopped = true;
    return true;
  }

  private budgetExhaustion(): string | null {
    const { maxRequestsPerRun, maxTotalMs } = this.config;
    if (this.report.requests >= maxRequestsPerRun) {
      return `budget of ${maxRequestsPerRun} requests reached`;
    }
    if (this.now() >= this.deadline) {
      return `time limit of ${Math.round(maxTotalMs / 60_000)} min reached`;
    }
    return null;
  }

  /** A slow or limited model is skipped once it reaches its own cap or cannot finish in time. */
  private isUnavailable(model: AiModelConfig, timeoutMs: number, isLast: boolean): boolean {
    const used = this.requestsByModel.get(model.id) ?? 0;
    const capped = model.maxRequestsPerRun !== undefined && used >= model.maxRequestsPerRun;
    const tooSlow = !isLast && this.deadline - this.now() < timeoutMs;
    if (!capped && !tooSlow) return false;
    this.disabled.add(model.id);
    const why = capped
      ? `limit of ${model.maxRequestsPerRun} requests reached`
      : 'request timeout longer than the remaining time';
    this.report.notes.push(`${model.id}: ${why}, model skipped for the rest of the run`);
    return true;
  }

  /** A refused request counts too: AI Studio shows failed requests in the quotas. */
  private async send(model: AiModelConfig, batch: Batch, timeoutMs: number) {
    assertLlmAllowed(batch);
    const prompt = buildBatchPrompt(batch, model.maxDescriptionChars);
    const estimated = Math.ceil((prompt.system.length + prompt.input.length) / CHARS_PER_TOKEN);
    await this.rateLimiter.waitForSlot(model, estimated);
    const entry = this.rateLimiter.record(model.id, estimated);
    this.report.requests++;
    this.requestsByModel.set(model.id, (this.requestsByModel.get(model.id) ?? 0) + 1);
    const { system, input } = prompt;
    const { thinkingLevel, temperature } = model;
    const result = await this.client.generate({
      model: model.id,
      system,
      input,
      thinkingLevel,
      temperature,
      timeoutMs,
    });
    if (result.ok && result.inputTokens) entry.tokens = result.inputTokens;
    return { prompt, result };
  }

  /** Invalid answers leave the jobs concerned on keywords, without a new attempt. */
  private accept(model: AiModelConfig, prompt: BatchPrompt, text: string): boolean {
    const { valid, rejected } = parseAssessments(text, prompt.sent, model.id);
    for (const [shortId, assessment] of valid) {
      this.assessments.set(prompt.ids.get(shortId)!, assessment);
    }
    this.report.byModel[model.id] = (this.report.byModel[model.id] ?? 0) + valid.size;
    if (rejected.length > 0) {
      const reasons = summarizeRejections(rejected);
      this.report.notes.push(`${model.id}: ${rejected.length} answer(s) rejected (${reasons})`);
    }
    this.failedBatches.set(model.id, 0);
    return true;
  }

  private dropBatch(model: AiModelConfig, batch: Batch, reason: string): boolean {
    this.report.notes.push(`${model.id}: ${reason}, ${batch.length} jobs left on keywords`);
    return true;
  }

  private disable(model: AiModelConfig, reason: string): boolean {
    this.disabled.add(model.id);
    this.report.notes.push(`${model.id}: ${reason}, model disabled for this run`);
    return false;
  }

  /** Only the last model waits, having no next model to hand the batch to. */
  private async waitBeforeRetry(model: AiModelConfig, result: FailedLlmResult, attempt: number) {
    const backoff = BASE_RETRY_WAIT_MS * 2 ** attempt;
    const wait = Math.min(result.retryAfterMs ?? backoff, this.config.maxRetryWaitMs);
    this.report.notes.push(
      `${model.id}: ${result.reason}, retrying in ${Math.round(wait / 1000)} s`,
    );
    await this.sleep(wait);
  }

  /** Circuit breaker: a model refusing too many batches in a row is disabled for the run. */
  private refuse(model: AiModelConfig, batch: Batch, reason: string, isLast: boolean): boolean {
    const next = isLast ? 'left on keywords' : 'passed to the next model';
    this.report.notes.push(`${model.id}: ${reason}, batch of ${batch.length} jobs ${next}`);
    const failures = (this.failedBatches.get(model.id) ?? 0) + 1;
    this.failedBatches.set(model.id, failures);
    if (failures >= this.config.maxFailedBatchesPerModel) {
      this.disabled.add(model.id);
      this.report.notes.push(
        `${model.id}: ${failures} batches refused in a row, model disabled for this run`,
      );
    }
    return false;
  }
}

async function runChain(
  eligible: Batch,
  options: AssessOptions,
  report: AiReport,
): Promise<Map<string, AiAssessment>> {
  if (eligible.length === 0) return new Map();
  if (!options.client) {
    report.notes.push('GEMINI_API_KEY missing: no call made');
    return new Map();
  }
  const config = options.config ?? aiConfig;
  const sleep = options.sleep ?? defaultSleep;
  const chain = new ModelChain(
    { client: options.client, config, sleep, now: options.now ?? Date.now },
    report,
  );
  await chain.assess(eligible);
  return chain.assessments;
}

/** Jobs forbidden to the AI (France Travail) never leave this process. */
export async function assessJobs(
  jobs: readonly ScoredJob[],
  options: AssessOptions,
): Promise<AssessResult> {
  const report: AiReport = { byModel: {}, keywordOnly: 0, forbidden: 0, requests: 0, notes: [] };
  const { eligible, fallback } = partitionForLlm(jobs);
  report.forbidden = fallback.length;
  const assessments = await runChain(eligible, options, report);
  report.keywordOnly = jobs.length - assessments.size;
  return { assessments, report };
}
