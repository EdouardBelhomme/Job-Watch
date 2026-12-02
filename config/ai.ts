/**
 * AI stage settings: model chain, batch sizes, free-tier limits, budgets and rating thresholds.
 * Free-tier quotas are only published in Google AI Studio and change often: see docs/ai.md for
 * the observations behind these values.
 */

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AiModelConfig {
  id: string;
  /** Jobs per request. */
  batchSize: number;
  /** Maximum description length sent, in characters; null sends the full description. */
  maxDescriptionChars: number | null;
  requestsPerMinute: number;
  tokensPerMinute: number;
  /** API `thinking_level`, or null when the model rejects it. */
  thinkingLevel: ThinkingLevel | null;
  /** API `temperature`, or null not to send it (Gemini 3.6 and later ignore it). */
  temperature: number | null;
  /** Timeout of one call to this model, when it differs from `requestTimeoutMs`. */
  timeoutMs?: number;
  /** Maximum requests to this model per run; beyond it, batches go to the next models. */
  maxRequestsPerRun?: number;
}

export interface AiConfig {
  /** Tried in order for every batch, from the most capable to the most available. */
  models: AiModelConfig[];
  /** Share of the per-minute limits actually used, over a sliding 60 s window. */
  rateLimitMargin: number;
  /** HTTP requests per run, retries and fallbacks included. */
  maxRequestsPerRun: number;
  /** Timeout of one call, unless the model sets its own. */
  requestTimeoutMs: number;
  /** Duration of the whole AI stage; the daily workflow stops after 20 minutes. */
  maxTotalMs: number;
  /** Retries of the last model on 429 or 503; other models hand the batch over at once. */
  lastModelRetries: number;
  maxRetryWaitMs: number;
  /** Circuit breaker: a model refusing this many batches in a row is disabled for the run. */
  maxFailedBatchesPerModel: number;
  /** Lower bounds of the mail blocks for an AI rating (0 to 10, after caps). */
  thresholds: { top: number; review: number; borderline: number };
  /** Rating cap when the AI reports fluent Swedish, a senior role or `minYears` years or more. */
  cap: { maxRating: number; minYears: number };
  /** Maximum length of the quote supporting the seniority, in words. */
  maxEvidenceWords: number;
}

export const aiConfig: AiConfig = {
  models: [
    {
      id: 'gemini-4-hydrogen',
      batchSize: 12,
      maxDescriptionChars: null,
      requestsPerMinute: 5,
      tokensPerMinute: 250_000,
      thinkingLevel: 'low',
      temperature: null,
      timeoutMs: 200_000,
      maxRequestsPerRun: 2,
    },
    {
      id: 'gemini-3.8-flash',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 5,
      tokensPerMinute: 250_000,
      thinkingLevel: null,
      temperature: null,
    },
    {
      id: 'gemini-3-flash-preview',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 5,
      tokensPerMinute: 250_000,
      thinkingLevel: 'low',
      temperature: 0,
    },
    {
      id: 'gemini-3.5-flash-lite',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 15,
      tokensPerMinute: 250_000,
      thinkingLevel: 'low',
      temperature: 0,
    },
    {
      id: 'gemini-3.1-flash-lite',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 15,
      tokensPerMinute: 250_000,
      thinkingLevel: 'low',
      temperature: 0,
    },
    {
      id: 'gemma-4-31b-it',
      batchSize: 3,
      maxDescriptionChars: 6000,
      requestsPerMinute: 30,
      tokensPerMinute: 16_000,
      thinkingLevel: null,
      temperature: 0,
    },
    {
      id: 'gemma-4-26b-a4b-it',
      batchSize: 3,
      maxDescriptionChars: 6000,
      requestsPerMinute: 30,
      tokensPerMinute: 16_000,
      thinkingLevel: null,
      temperature: 0,
    },
  ],
  rateLimitMargin: 0.85,
  maxRequestsPerRun: 40,
  requestTimeoutMs: 90_000,
  maxTotalMs: 12 * 60_000,
  lastModelRetries: 1,
  maxRetryWaitMs: 35_000,
  maxFailedBatchesPerModel: 2,
  thresholds: { top: 8, review: 5, borderline: 3 },
  cap: { maxRating: 4, minYears: 3 },
  maxEvidenceWords: 15,
};
