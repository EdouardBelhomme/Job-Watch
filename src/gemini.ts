import { responseSchema } from './aiSchema.js';

// API Interactions de Gemini (l'API recommandée ; generateContent est désormais « legacy »).
// Documentation : https://aistudio.google.com/api-reference/interactions-api/create-interaction.md
// Format confirmé par appels réels le 12/11/2026 : réponse `{ status, usage, steps[] }`, le texte est
// dans les étapes `model_output` ; erreurs `{ error: { code, message } }`, en-tête `retry-after` sur 503.
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';

export interface LlmRequest {
  model: string;
  system: string;
  input: string;
  thinkingLevel: string | null;
  temperature: number | null;
  timeoutMs: number;
}

export type LlmResult =
  | { ok: true; text: string; totalTokens: number | null; inputTokens?: number | null }
  | {
      ok: false;
      /** 'retry' : surcharge ou limite par minute, passagère. 'model' : ce modèle est inutilisable pour toute l'exécution. 'batch' : seule cette réponse est inutilisable. */
      kind: 'retry' | 'model' | 'batch';
      reason: string;
      retryAfterMs: number | null;
    };

/** Ce que l'étage IA attend d'un client ; les tests en fournissent un simulé. */
export interface LlmClient {
  generate(request: LlmRequest): Promise<LlmResult>;
}

interface InteractionResponse {
  status?: string;
  usage?: { total_tokens?: number; total_input_tokens?: number };
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  error?: { code?: string; message?: string };
}

export function geminiClient(apiKey: string): LlmClient {
  return {
    async generate({ model, system, input, thinkingLevel, temperature, timeoutMs }) {
      let res: Response;
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          // La clé passe en en-tête, jamais dans l'URL : elle ne peut pas finir dans un journal.
          headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json', 'Api-Revision': API_REVISION },
          body: JSON.stringify({
            model,
            system_instruction: system,
            input,
            response_format: { type: 'text', mime_type: 'application/json', schema: responseSchema },
            generation_config: {
              max_output_tokens: 8192,
              ...(thinkingLevel ? { thinking_level: thinkingLevel } : {}),
              ...(temperature !== null ? { temperature } : {}),
            },
            // Pas de conservation côté Google pour une relecture ultérieure.
            store: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const timedOut = err instanceof Error && err.name === 'TimeoutError';
        return { ok: false, kind: 'retry', reason: timedOut ? `délai de ${Math.round(timeoutMs / 1000)} s dépassé` : 'erreur réseau', retryAfterMs: null };
      }

      let data: InteractionResponse = {};
      try {
        data = (await res.json()) as InteractionResponse;
      } catch {
        // Corps illisible : traité plus bas selon le statut HTTP.
      }

      if (!res.ok) {
        const code = data.error?.code ?? `http_${res.status}`;
        const reason = `HTTP ${res.status} ${code}`;
        const retryAfter = Number(res.headers.get('retry-after'));
        const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null;
        // Quota journalier épuisé : attendre ne sert à rien, on passe au modèle suivant.
        if (code === 'quota_exceeded') return { ok: false, kind: 'model', reason, retryAfterMs: null };
        if (res.status === 429 || res.status >= 500) return { ok: false, kind: 'retry', reason, retryAfterMs };
        return { ok: false, kind: 'model', reason, retryAfterMs: null };
      }

      const text = (data.steps ?? [])
        .filter((step) => step.type === 'model_output')
        .flatMap((step) => step.content ?? [])
        .map((part) => part.text ?? '')
        .join('');
      if (data.status !== 'completed' || !text.trim()) {
        return { ok: false, kind: 'batch', reason: `réponse inexploitable (statut ${data.status ?? 'inconnu'})`, retryAfterMs: null };
      }
      return { ok: true, text, totalTokens: data.usage?.total_tokens ?? null, inputTokens: data.usage?.total_input_tokens ?? null };
    },
  };
}
