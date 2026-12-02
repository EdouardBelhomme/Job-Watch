/** HTTP helpers: timeouts, retries, call budgets and URL redaction. */

const USER_AGENT = 'job-watch (personal job search)';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ERROR_BODY_LENGTH = 300;
const BASE_BACKOFF_MS = 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Masks credentials that could be passed as URL parameters before a URL is displayed. */
export function redactUrl(url: string): string {
  return url.replace(/\b(api_key|app_key|key|token|client_secret)=[^&\s]+/g, '$1=***');
}

/** Non-2xx response; the URL is redacted and the body truncated. */
export class HttpError extends Error {
  readonly url: string;

  constructor(
    readonly status: number,
    url: string,
    body: string,
  ) {
    const safeUrl = redactUrl(url);
    super(`HTTP ${status} on ${safeUrl}: ${body.slice(0, MAX_ERROR_BODY_LENGTH)}`);
    this.url = safeUrl;
  }
}

/** `fetch` with a timeout, retrying 429, 5xx and network errors with exponential backoff. */
export async function request(url: string, init: RequestInit = {}, retries = 2): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return response;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= retries) {
        throw new HttpError(response.status, url, await response.text());
      }
    } catch (error) {
      if (error instanceof HttpError || attempt >= retries) throw error;
    }
    await sleep(BASE_BACKOFF_MS * 2 ** attempt);
  }
}

/** GET request parsed as JSON. */
export async function getJson<T>(url: string): Promise<T> {
  const response = await request(url);
  return (await response.json()) as T;
}

export class BudgetExhaustedError extends Error {
  constructor(label: string, max: number) {
    super(`[${label}] budget of ${max} calls reached`);
  }
}

/**
 * Call counter for APIs with a quota. Every HTTP request actually sent counts
 * as one call, so no automatic retry is made: it would make the count wrong.
 */
export class CallBudget {
  used = 0;

  constructor(
    readonly label: string,
    readonly max: number,
  ) {}

  get remaining(): number {
    return Math.max(0, this.max - this.used);
  }

  async request(url: string, init: RequestInit = {}): Promise<Response> {
    if (this.used >= this.max) throw new BudgetExhaustedError(this.label, this.max);
    this.used++;
    return request(url, init, 0);
  }
}
