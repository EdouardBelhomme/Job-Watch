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
  /** Délai maximal d'un appel à ce modèle, s'il diffère de `requestTimeoutMs`. */
  timeoutMs?: number;
  /** Requêtes au plus vers ce modèle par exécution : au-delà, les lots passent aux modèles suivants. */
  maxRequestsPerRun?: number;
}

export const aiConfig = {
  /**
   * Chaîne de modèles, du plus capable au plus disponible, essayée dans l'ordre pour chaque lot.
   * Après le dernier : score par mots-clés. Plus la chaîne est longue et variée, moins un 503
   * (« high demand », très fréquent sur le niveau gratuit) laisse d'offres sans note.
   * Appels réels du 17/11/2026 : gemini-3-flash-preview et gemma-4-26b-a4b-it ont répondu ;
   * gemini-4-hydrogen et gemini-3.8-flash étaient en 503 ; gemini-2.5-flash n'est plus disponible
   * (404) ; Gemini 4 Argon et Carbon ont un quota de 0 sur le niveau gratuit.
   */
  models: [
    {
      // Le plus capable du niveau gratuit, mais 5 requêtes/min et 20 par jour : assez pour un envoi
      // quotidien, pas pour un rattrapage. Gemini 4 ignore `temperature` (documentation).
      // Lent : 12 offres en 178 s avec la réflexion par défaut, 114 s avec `thinking_level: low`
      // (appels réels du 17/11/2026), d'où des lots de 12 et un délai propre de 200 s : une requête
      // abandonnée semble décomptée quand même (AI Studio, 24/11/2026), autant lui laisser le temps.
      // Deux requêtes au plus par exécution : sur un rattrapage de 237 offres, il a pris les
      // 10 minutes de l'étage à lui seul et 189 offres sont restées sans note (17/11/2026).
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
      // Mêmes quotas que Hydrogen. Gemini 3.6 et suivants ignorent `temperature` (documentation).
      // Délai commun de 90 s : un délai plus court gaspillait une des 20 requêtes du jour,
      // décomptée même abandonnée (15/20 en AI Studio sans aucune réponse reçue, 24/11/2026).
      id: 'gemini-3.8-flash',
      batchSize: 20,
      maxDescriptionChars: null,
      requestsPerMinute: 5,
      tokensPerMinute: 250_000,
      thinkingLevel: null,
      temperature: null,
    },
    {
      // Version « preview » : peut disparaître ; un 404 l'écarte alors pour l'exécution.
      // A accepté `thinking_level: low` le 17/11/2026 et noté 12 offres en 9 s quand il était disponible.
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
    {
      // Quota séparé de Gemma 4 31B, mêmes limites et même refus de `thinking_level`.
      id: 'gemma-4-26b-a4b-it',
      batchSize: 3,
      maxDescriptionChars: 6000,
      requestsPerMinute: 30,
      tokensPerMinute: 16_000,
      thinkingLevel: null,
      temperature: 0,
    },
  ] as AiModelConfig[],

  /**
   * Part des limites par minute réellement utilisée, pour garder une marge. Calculée sur une fenêtre
   * glissante de 60 s qui inclut la requête à envoyer (Gemma 4 26B a culminé à 89 % avec l'ancien
   * calcul, fondé sur la requête précédente : AI Studio, 24/11/2026).
   */
  rateLimitMargin: 0.85,

  /** Requêtes HTTP au plus par exécution, tentatives et replis compris. */
  maxRequestsPerRun: 40,
  /** Délai maximal d'un appel, sauf modèle qui fixe le sien. */
  requestTimeoutMs: 90_000,
  /**
   * Durée maximale de tout l'étage IA : au-delà, le reste part sur les mots-clés (le workflow
   * s'arrête à 20 minutes). Un modèle dont le délai d'appel dépasse le temps restant n'est plus essayé.
   */
  maxTotalMs: 12 * 60_000,
  /**
   * Sur 429 ou 503, le lot passe au modèle suivant sans attendre. Seul le dernier modèle de la
   * chaîne, faute de suivant, attend puis retente : nombre de nouvelles tentatives et attente maximale.
   */
  lastModelRetries: 1,
  maxRetryWaitMs: 35_000,
  /**
   * Coupe-circuit : un modèle qui refuse ce nombre de lots d'affilée (429, 503, délai dépassé) est
   * écarté pour l'exécution. Le lot suivant retente donc un modèle en échec une fois, pas plus :
   * avec sept modèles, retenter chacun à chaque lot ferait perdre le temps de l'étage en 503 et en
   * délais de 90 s (constaté le 12/11/2026 : 8 minutes perdues sur Gemma, aucune offre notée).
   */
  maxFailedBatchesPerModel: 2,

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
