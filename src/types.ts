export type SourceName = 'france-travail' | 'jobtech' | 'jobtech-links' | 'ats';

export type Area = 'bordeaux' | 'stockholm';

/** Format commun à toutes les sources. Tout ce qui suit le pipeline ne connaît que ce type. */
export interface Job {
  /** Identifiant stable et unique : `${source}:${sourceId}`. */
  id: string;
  source: SourceName;
  sourceId: string;
  /**
   * Identifiants (`source:id`) de la même annonce dans d'autres sources, quand la source les connaît.
   * L'orchestrateur ne garde qu'un exemplaire : celui de la source listée en premier.
   */
  alsoKnownAs?: string[];
  /** Intitulés différents sous lesquels la même annonce a été publiée (doublons fusionnés). */
  otherTitles?: string[];
  area: Area;
  title: string;
  company: string | null;
  /** Libellé lisible de la localisation, tel que fourni par la source. */
  location: string;
  /** Texte brut de l'annonce (sans HTML). */
  description: string;
  /** Lien vers la fiche de poste (site de l'entreprise si disponible, sinon la plateforme). */
  url: string;
  /** Date de publication ISO 8601, ou null si inconnue. */
  publishedAt: string | null;
  /** Libellé du contrat tel que fourni (« CDI », « Tills vidare »…). */
  contractType: string | null;
  /** Libellé d'expérience tel que fourni, ou null. */
  experience: string | null;
  salary: string | null;
  /**
   * L'offre peut-elle être transmise à un modèle d'IA ? Renseigné par la source à partir de
   * src/policy.ts (false pour France Travail). Vérifié par src/llm.ts avant tout envoi.
   */
  llmAllowed: boolean;
}

export interface FetchContext {
  /** Nombre de jours à remonter. Le recouvrement entre deux exécutions est absorbé par seen.json. */
  lookbackDays: number;
}

/** Source volontairement non interrogée : ce n'est pas une erreur. */
export interface SourceSkip {
  kind: 'pending-access' | 'not-configured';
  reason: string;
}

/** État d'une source pour une exécution : résumé en console et pied du mail. */
export type SourceReport = {
  name: SourceName;
  warnings: string[];
  apiCalls?: { used: number; max: number };
} & ({ status: 'ok'; jobs: number } | { status: 'skipped'; skip: SourceSkip } | { status: 'error'; error: string });

export interface JobSource {
  name: SourceName;
  /** Non nul si la source ne doit pas être appelée pour cette exécution. Ne fait aucun appel réseau. */
  skip?(): SourceSkip | null;
  /** Appels d'API consommés par la dernière exécution, pour les sources à quota. */
  apiCalls?(): { used: number; max: number };
  /** Anomalies partielles de la dernière exécution (entreprise injoignable, format non reconnu…), à afficher dans le résumé. */
  warnings?(): string[];
  /** Doit lever une erreur en cas d'échec : l'orchestrateur isole chaque source avec Promise.allSettled. */
  fetchJobs(ctx: FetchContext): Promise<Job[]>;
}

/** Bloc du mail. */
export type Block = 'top' | 'aRegarder' | 'limite';

export interface ScoredJob extends Job {
  score: number;
  /** Libellés des règles déclenchées, affichés dans le mail pour comprendre le score. */
  reasons: string[];
  /** Étiquettes de stack et de niveau des règles appliquées (« TypeScript », « junior »…). */
  tags: string[];
  /** Résumé en deux phrases en français, rempli par l'étage IA. Sans lui, le mail montre un extrait. */
  summary?: string;
  /** Étiquettes d'information (« suédois requis », « télétravail complet »…). */
  flags: string[];
  /** Intitulé hors sujet (commercial, stage, alternance…). */
  excluded: boolean;
  /** Au moins une règle d'entrée déclenchée : stack ou intitulé de développeur. */
  eligible: boolean;
  /** Bloc du mail, ou null si l'offre n'est pas retenue (exclue, non éligible ou sous le seuil). */
  block: Block | null;
}
