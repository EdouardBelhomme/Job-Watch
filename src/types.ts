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

/** Fiche d'évaluation d'une offre par l'IA, après validation (src/aiSchema.ts). */
export interface AiAssessment {
  /** Modèle qui a produit la fiche. */
  model: string;
  /** Pertinence pour le profil, de 0 à 10, telle que rendue par le modèle (avant plafonds). */
  pertinence: number;
  /** Niveau retenu : celui du modèle seulement si sa citation a été retrouvée dans l'annonce. */
  niveau: 'junior_accepte' | 'intermediaire' | 'senior' | 'non_precise';
  /** Citation exacte de l'annonce qui justifie le niveau, vérifiée dans le texte envoyé. */
  preuveNiveau: string | null;
  /** Niveau annoncé par le modèle quand il a été ramené à « non précisé » faute de citation vérifiable. */
  niveauNonProuve?: 'junior_accepte' | 'intermediaire' | 'senior';
  anneesExperience: number | null;
  langue: 'anglais_suffisant' | 'suedois_requis' | 'suedois_apprecie' | 'francais' | 'non_precise';
  employeur: 'entreprise_finale' | 'esn' | 'cabinet_placement' | 'non_precise';
  stack: string[];
  modeTravail: 'sur_site' | 'hybride' | 'teletravail_complet' | 'non_precise';
  /**
   * Deux phrases, en anglais pour Stockholm, en français pour Bordeaux. Null si, une fois retirée
   * une affirmation de niveau non prouvée, il ne reste rien.
   */
  resume: string | null;
  /** Intitulé traduit en anglais (offres de Stockholm seulement), s'il diffère de l'original. */
  intitule?: string;
}

/** Bilan de l'étage IA pour une exécution : résumé en console et pied du mail. */
export interface AiReport {
  /** Offres évaluées, par modèle. */
  byModel: Record<string, number>;
  /** Offres restées sur le score par mots-clés. */
  keywordOnly: number;
  /** Parmi elles, offres dont la source interdit l'envoi à une IA. */
  forbidden: number;
  /** Requêtes HTTP émises, tentatives comprises. */
  requests: number;
  /** Incidents : 429, modèle abandonné, réponses écartées, budget atteint… */
  notes: string[];
}

/** Bloc du mail. */
export type Block = 'top' | 'aRegarder' | 'limite';

export interface ScoredJob extends Job {
  score: number;
  /** Libellés des règles déclenchées, affichés dans le mail pour comprendre le score. */
  reasons: string[];
  /** Étiquettes de stack et de niveau des règles appliquées (« TypeScript », « junior »…). */
  tags: string[];
  /** Évaluation de l'IA quand elle a répondu pour cette offre. Sans elle, le mail montre un extrait. */
  ai?: AiAssessment;
  /** Note finale de l'IA, après plafonds : c'est elle qui décide du bloc. */
  aiNote?: number;
  /** Pourquoi la note a été plafonnée (« suédois requis », « senior », « 4 ans exigés »). */
  aiCapReason?: string;
  /** Pourquoi l'offre est tenue hors du premier bloc d'après les mots-clés (« senior », « suédois requis »). */
  aiTopExclusion?: string;
  /** Étiquettes d'information (« suédois requis », « télétravail complet »…). */
  flags: string[];
  /** Intitulé hors sujet (commercial, stage, alternance…). */
  excluded: boolean;
  /** Intitulé senior, lead ou architecte d'après les mots-clés. */
  seniorTitle: boolean;
  /** Au moins une règle d'entrée déclenchée : stack ou intitulé de développeur. */
  eligible: boolean;
  /** Bloc du mail, ou null si l'offre n'est pas retenue (exclue, non éligible ou sous le seuil). Décidé par les mots-clés, puis par l'IA quand elle a répondu. */
  block: Block | null;
}
