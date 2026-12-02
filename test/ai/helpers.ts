/** Fixtures of the AI tests: numbered jobs, answer entries, fake clients and a short model chain. */
import { aiConfig, type AiConfig, type AiModelConfig } from '../../config/ai.js';
import type { LlmClient, LlmRequest, LlmResult } from '../../src/ai/gemini.js';
import type { Job, ScoredJob } from '../../src/types.js';
import { makeScoredJob } from '../helpers.js';

export interface FakeClient {
  client: LlmClient;
  requests: LlmRequest[];
}

/** A junior React job in Stockholm, numbered so that its text can be told apart in a request. */
export function makeAiJob(n: number, overrides: Partial<Job> = {}): ScoredJob {
  return makeScoredJob({
    id: `jobtech:${n}`,
    sourceId: String(n),
    title: `Frontendutvecklare ${n}`,
    company: `Bolag ${n} AB`,
    description: `TypeScript och React. Vi söker en junior utvecklare. Annons nummer ${n}.`,
    url: `https://example.com/jobs/${n}`,
    contractType: 'Tills vidare – Heltid',
    ...overrides,
  });
}

/** One entry of a model answer, valid unless overridden. */
export function makeEntry(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    relevance: 8,
    seniority: 'junior_ok',
    seniority_evidence: 'Vi söker en junior utvecklare',
    years_required: null,
    language: 'english_ok',
    employer_type: 'direct_employer',
    stack: ['TypeScript', 'React'],
    work_mode: 'hybrid',
    localized_title: 'Frontend developer',
    summary:
      'Builds the web interfaces of the product in React. Open to juniors, English is enough.',
    ...overrides,
  };
}

/** Short ids (j1, j2…) present in a request. */
export function idsIn(request: LlmRequest): string[] {
  return [...request.input.matchAll(/<job-[0-9a-f]+ id="(j\d+)">/g)].map((match) => match[1]!);
}

/** A valid answer for every job of the request. */
export function answerAll(
  request: LlmRequest,
  overrides: (id: string) => Record<string, unknown> = () => ({}),
): LlmResult {
  const jobs = idsIn(request).map((id) => makeEntry(id, overrides(id)));
  return { ok: true, text: JSON.stringify({ jobs }), totalTokens: 1000 };
}

/** `reply` decides every answer; every request is kept for the assertions. */
export function fakeClient(reply: (request: LlmRequest, call: number) => LlmResult): FakeClient {
  const requests: LlmRequest[] = [];
  const client: LlmClient = {
    generate: async (request) => {
      requests.push(request);
      return reply(request, requests.length);
    },
  };
  return { client, requests };
}

export function modelById(id: string): AiModelConfig {
  return aiConfig.models.find((model) => model.id === id)!;
}

/** Three-model chain for behaviour tests; the real chain is checked on its own. */
export const CHAIN3: AiConfig = {
  ...aiConfig,
  models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemma-4-31b-it'].map(modelById),
};

export const [PRIMARY, SECOND, GEMMA] = CHAIN3.models.map((model) => model.id) as [
  string,
  string,
  string,
];

export const NO_WAIT = { sleep: async () => {}, now: () => 0, config: CHAIN3 };

export const BUSY: LlmResult = {
  ok: false,
  kind: 'retry',
  reason: 'HTTP 503 service_unavailable',
  retryAfterMs: 30_000,
};

export const TOO_MANY: LlmResult = {
  ok: false,
  kind: 'retry',
  reason: 'HTTP 429 rate_limit_exceeded',
  retryAfterMs: 30_000,
};

export const QUOTA_EXCEEDED: LlmResult = {
  ok: false,
  kind: 'model',
  reason: 'HTTP 429 quota_exceeded',
  retryAfterMs: null,
};
