const USER_AGENT = 'job-watch (veille personnelle)';

/** Masque les identifiants qui seraient passés en paramètres d'URL avant tout affichage. */
export function redactUrl(url: string): string {
  return url.replace(/\b(api_key|app_key|key|token|client_secret)=[^&\s]+/g, '$1=***');
}

export class HttpError extends Error {
  public url: string;

  constructor(
    public status: number,
    url: string,
    body: string,
  ) {
    const safeUrl = redactUrl(url);
    super(`HTTP ${status} sur ${safeUrl} : ${body.slice(0, 300)}`);
    this.url = safeUrl;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** fetch avec délai maximal et nouvelles tentatives sur 429 / 5xx / erreur réseau. */
export async function request(url: string, init: RequestInit = {}, retries = 2): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) throw new HttpError(res.status, url, await res.text());
    } catch (err) {
      if (err instanceof HttpError || attempt >= retries) throw err;
    }
    await sleep(1000 * 2 ** attempt);
  }
}

export class BudgetExhaustedError extends Error {
  constructor(label: string, max: number) {
    super(`[${label}] budget de ${max} appels atteint`);
  }
}

/**
 * Compteur d'appels pour les API à quota. Chaque requête HTTP réellement émise compte
 * pour un appel : pas de nouvelle tentative automatique, sinon le compte serait faux.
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
