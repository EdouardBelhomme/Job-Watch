/**
 * Étage IA : résumé et note de pertinence. Identifiants de modèles lus le 12/11/2026 via
 * `GET https://generativelanguage.googleapis.com/v1beta/models`. Quotas du niveau gratuit lus
 * dans AI Studio le 11/11/2026 ; ils ne sont publiés nulle part ailleurs et peuvent changer.
 */
export interface AiModelConfig {
  id: string;
  /** Offres par requête. */
  batchSize: number;
  /** Longueur maximale de la description envoyée, en caractères. null = description complète. */
  maxDescriptionChars: number | null;
  requestsPerMinute: number;
  tokensPerMinute: number;
  /** `thinking_level` de l'API, ou null si le modèle ne l'accepte pas. */
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | null;
}

export const aiConfig = {
  /** Modèle principal, puis repli n° 1. Le repli n° 2 est le score par mots-clés, sans appel. */
  models: [
    {
      id: 'gemini-3.5-flash-lite',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 15,
      tokensPerMinute: 250_000,
      thinkingLevel: 'low',
    },
    {
      // 16 000 jetons par minute : lots de 5 offres à description tronquée (environ 4 000 jetons).
      // Gemma refuse `thinking_level: low` (« not supported for this model », constaté le 12/11/2026).
      id: 'gemma-4-31b-it',
      batchSize: 5,
      maxDescriptionChars: 1500,
      requestsPerMinute: 30,
      tokensPerMinute: 16_000,
      thinkingLevel: null,
    },
  ] as AiModelConfig[],

  /** Requêtes HTTP au plus par exécution, tentatives et replis compris. */
  maxRequestsPerRun: 30,
  /** Délai maximal d'un appel. */
  requestTimeoutMs: 90_000,
  /** Durée maximale de tout l'étage IA : au-delà, le reste part sur les mots-clés (le workflow s'arrête à 15 minutes). */
  maxTotalMs: 6 * 60_000,
  /** Sur 429 ou 503 : nombre de nouvelles tentatives avant de passer au modèle suivant, et attente maximale. */
  retries: 1,
  maxRetryWaitMs: 35_000,

  /** Blocs du mail quand l'IA a noté l'offre (pertinence de 0 à 10). En dessous de `limite`, l'offre n'est pas envoyée. */
  thresholds: { top: 8, aRegarder: 5, limite: 0 },
};
