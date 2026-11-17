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
  /** `temperature` de l'API, ou null pour ne pas l'envoyer (Gemini 3.6 et suivants l'ignorent). */
  temperature: number | null;
}

export const aiConfig = {
  /**
   * Chaîne de modèles, essayée dans l'ordre pour chaque lot. Après le dernier : score par mots-clés.
   * Température 0 : acceptée sans avertissement par les trois modèles (appels réels du 12/11/2026).
   */
  models: [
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
      // 16 000 jetons par minute : lots de 3 offres, 6 000 caractères au plus chacune (début et fin
      // de l'annonce), soit environ 8 000 jetons par requête, espacées en conséquence.
      // Gemma refuse `thinking_level: low` (« not supported for this model », constaté le 12/11/2026).
      id: 'gemma-4-31b-it',
      batchSize: 3,
      maxDescriptionChars: 6000,
      requestsPerMinute: 30,
      tokensPerMinute: 16_000,
      thinkingLevel: null,
      temperature: 0,
    },
  ] as AiModelConfig[],

  /** Part des limites par minute réellement utilisée, pour garder une marge. */
  rateLimitMargin: 0.85,

  /** Requêtes HTTP au plus par exécution, tentatives et replis compris. */
  maxRequestsPerRun: 30,
  /** Délai maximal d'un appel. */
  requestTimeoutMs: 90_000,
  /** Durée maximale de tout l'étage IA : au-delà, le reste part sur les mots-clés (le workflow s'arrête à 15 minutes). */
  maxTotalMs: 8 * 60_000,
  /**
   * Sur 429 ou 503, le lot passe au modèle suivant sans attendre. Seul le dernier modèle de la
   * chaîne, faute de suivant, attend puis retente : nombre de nouvelles tentatives et attente maximale.
   */
  lastModelRetries: 1,
  maxRetryWaitMs: 35_000,
  /**
   * Coupe-circuit du dernier modèle : après ce nombre de lots refusés d'affilée (attente et nouvel
   * essai compris), il est écarté pour l'exécution. Sans cela, un dernier modèle indisponible
   * consomme tout le temps de l'étage et les lots suivants ne retentent jamais le modèle principal
   * (constaté le 12/11/2026 : 8 minutes perdues, aucune offre notée).
   */
  lastModelMaxFailedBatches: 2,

  /**
   * Blocs du mail quand l'IA a noté l'offre (note finale de 0 à 10, après plafonds).
   * En dessous de `limite`, donc à 2 ou moins, l'offre n'est pas envoyée : elle est comptée
   * « écartée par l'IA » dans le pied du mail et entre dans seen.json.
   */
  thresholds: { top: 8, aRegarder: 5, limite: 3 },

  /**
   * Plafond appliqué dans le code à la note de l'IA quand elle répond « suédois requis »,
   * niveau « senior » ou au moins `minYears` années d'expérience exigées.
   */
  cap: { maxNote: 4, minYears: 3 },

  /** Citation justifiant le niveau : nombre de mots au plus. */
  maxEvidenceWords: 15,
};
