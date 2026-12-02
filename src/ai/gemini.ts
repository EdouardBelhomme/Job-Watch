/**
 * Client of the Gemini Interactions API, the recommended API (generateContent is legacy).
 * Reference: https://aistudio.google.com/api-reference/interactions-api/create-interaction.md
 */
import { responseSchema } from './schema.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';
const MAX_OUTPUT_TOKENS = 8192;

export interface LlmRequest {
  model: string;
  system: string;
  input: string;
  thinkingLevel: string | null;
  temperature: number | null;
  timeoutMs: number;
}

/**
 * - `retry`: overload or per-minute limit, temporary.
 * - `model`: this model is unusable for the whole run (daily quota, rejected request).
 * - `batch`: only this answer is unusable.
 */
export type LlmFailureKind = 'retry' | 'model' | 'batch';

export type LlmResult =
  | { ok: true; text: string; totalTokens: number | null; inputTokens?: number | null }
  | { ok: false; kind: LlmFailureKind; reason: string; retryAfterMs: number | null };

/** What the AI stage expects from a client; tests provide a fake one. */
export interface LlmClient {
  generate(request: LlmRequest): Promise<LlmResult>;
}

interface InteractionResponse {
  status?: string;
  usage?: { total_tokens?: number; total_input_tokens?: number };
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  error?: { code?: string; message?: string };
}

/** `store: false`: Google keeps nothing for a later replay. */
function buildBody(request: LlmRequest): string {
  return JSON.stringify({
    model: request.model,
    system_instruction: request.system,
    input: request.input,
    response_format: { type: 'text', mime_type: 'application/json', schema: responseSchema },
    generation_config: {
      max_output_tokens: MAX_OUTPUT_TOKENS,
      ...(request.thinkingLevel ? { thinking_level: request.thinkingLevel } : {}),
      ...(request.temperature !== null ? { temperature: request.temperature } : {}),
    },
    store: false,
  });
}

function failure(
  kind: LlmFailureKind,
  reason: string,
  retryAfterMs: number | null = null,
): LlmResult {
  return { ok: false, kind, reason, retryAfterMs };
}

function networkFailure(error: unknown, timeoutMs: number): LlmResult {
  const timedOut = error instanceof Error && error.name === 'TimeoutError';
  const reason = timedOut
    ? `timeout of ${Math.round(timeoutMs / 1000)} s exceeded`
    : 'network error';
  return failure('retry', reason);
}

function parseRetryAfter(headers: Headers): number | null {
  const seconds = Number(headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/** An exhausted daily quota is not temporary: waiting is useless, the next model takes over. */
function httpFailure(response: Response, data: InteractionResponse): LlmResult {
  const code = data.error?.code ?? `http_${response.status}`;
  const reason = `HTTP ${response.status} ${code}`;
  if (code === 'quota_exceeded') return failure('model', reason);
  if (response.status === 429 || response.status >= 500) {
    return failure('retry', reason, parseRetryAfter(response.headers));
  }
  return failure('model', reason);
}

/** An unreadable body is handled from the HTTP status alone. */
async function readBody(response: Response): Promise<InteractionResponse> {
  try {
    return (await response.json()) as InteractionResponse;
  } catch {
    return {};
  }
}

function extractText(data: InteractionResponse): string {
  return (data.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .map((part) => part.text ?? '')
    .join('');
}

/** A response that is not completed or has no text is unusable for this batch only. */
function toResult(data: InteractionResponse): LlmResult {
  const text = extractText(data);
  if (data.status !== 'completed' || !text.trim()) {
    return failure('batch', `unusable response (status ${data.status ?? 'unknown'})`);
  }
  const usage = data.usage;
  const inputTokens = usage?.total_input_tokens ?? null;
  return { ok: true, text, totalTokens: usage?.total_tokens ?? null, inputTokens };
}

/** The API key travels in a header, never in the URL, so it cannot end up in a log. */
export class GeminiClient implements LlmClient {
  constructor(private readonly apiKey: string) {}

  async generate(request: LlmRequest): Promise<LlmResult> {
    const response = await this.post(request);
    if (!(response instanceof Response)) return response;
    const data = await readBody(response);
    return response.ok ? toResult(data) : httpFailure(response, data);
  }

  private async post(request: LlmRequest): Promise<Response | LlmResult> {
    try {
      return await fetch(ENDPOINT, {
        method: 'POST',
        headers: this.headers(),
        body: buildBody(request),
        signal: AbortSignal.timeout(request.timeoutMs),
      });
    } catch (error) {
      return networkFailure(error, request.timeoutMs);
    }
  }

  private headers(): Record<string, string> {
    return {
      'x-goog-api-key': this.apiKey,
      'content-type': 'application/json',
      'Api-Revision': API_REVISION,
    };
  }
}
