import { aiConfig } from '../config/ai.js';
import type { AiAssessment } from './types.js';

export const NIVEAUX = ['junior_accepte', 'intermediaire', 'senior', 'non_precise'] as const;
export const LANGUES = ['anglais_suffisant', 'suedois_requis', 'suedois_apprecie', 'francais', 'non_precise'] as const;
export const EMPLOYEURS = ['entreprise_finale', 'esn', 'cabinet_placement', 'non_precise'] as const;
export const MODES_TRAVAIL = ['sur_site', 'hybride', 'teletravail_complet', 'non_precise'] as const;

/** Schéma JSON transmis à l'API (`response_format.schema`). Les bornes sont revérifiées ici : l'API ne les garantit pas toutes. */
export const responseSchema = {
  type: 'object',
  properties: {
    offres: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: "Identifiant de l'offre, recopié tel quel." },
          pertinence: { type: 'integer', minimum: 0, maximum: 10 },
          niveau: { type: 'string', enum: NIVEAUX },
          preuve_niveau: { type: ['string', 'null'], description: "Citation exacte de l'annonce, 15 mots au plus, qui justifie le niveau. null si le niveau est non_precise." },
          annees_experience: { type: ['integer', 'null'], description: "Années d'expérience exigées, null si non indiqué." },
          langue: { type: 'string', enum: LANGUES },
          employeur: { type: 'string', enum: EMPLOYEURS },
          stack: { type: 'array', items: { type: 'string' }, description: 'Technologies centrales du poste, 6 au plus.' },
          mode_travail: { type: 'string', enum: MODES_TRAVAIL },
          intitule: { type: 'string', description: "Intitulé dans la langue de la fiche (traduit en anglais pour une fiche en anglais)." },
          resume: { type: 'string', description: 'Deux phrases dans la langue de la fiche.' },
        },
        required: ['id', 'pertinence', 'niveau', 'preuve_niveau', 'annees_experience', 'langue', 'employeur', 'stack', 'mode_travail', 'intitule', 'resume'],
      },
    },
  },
  required: ['offres'],
} as const;

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === 'string' && (values as readonly string[]).includes(value);

/** Une adresse web ou mail, ou du balisage, n'a rien à faire dans un résumé ou un nom de techno. */
const SUSPICIOUS = /https?:|www\.|[\w.-]+@[\w-]+\.\w|<[a-z/!]/i;

/** Forme de comparaison d'une citation et de l'annonce : casse, espaces, guillemets et tirets unifiés. */
const comparable = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Citation retenue si elle tient en 15 mots et figure telle quelle dans le texte envoyé au modèle.
 * Renvoie la citation nettoyée, ou null si elle est absente, trop longue ou introuvable.
 */
export function verifyEvidence(quote: unknown, sentText: string): string | null {
  if (typeof quote !== 'string') return null;
  // Guillemets et points de suspension ajoutés autour de la citation par le modèle.
  const cleaned = quote.replace(/\s+/g, ' ').trim().replace(/^["'«»“”„…. ]+|["'«»“”„… ]+$/g, '');
  if (cleaned.length < 3 || cleaned.split(' ').length > aiConfig.maxEvidenceWords) return null;
  if (SUSPICIOUS.test(cleaned)) return null;
  return comparable(sentText).includes(comparable(cleaned)) ? cleaned : null;
}

/** Phrases du résumé qui affirment que le poste est junior : à retirer quand ce niveau n'est pas prouvé. */
const JUNIOR_CLAIM = /\b(juniors?|d[ée]butants?|d[ée]butantes?|jeunes? dipl[ôo]m[ée]e?s?|sans exp[ée]rience|premier emploi|premi[èe]re exp[ée]rience|entry[\s-]level|graduates?|new grads?|beginners?|no (prior )?experience|first job|early[\s-]career)\b/i;

function withoutJuniorClaim(resume: string): string | null {
  const sentences = resume.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [resume];
  const kept = sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence && !JUNIOR_CLAIM.test(sentence));
  return kept.length > 0 ? kept.join(' ') : null;
}

/** Contrôle d'une entrée. Renvoie la raison du rejet, ou l'évaluation validée. `sentText` : l'annonce telle qu'envoyée au modèle. */
function validateEntry(entry: unknown, model: string, sentText: string, originalTitle: string, translateTitle: boolean): AiAssessment | string {
  if (typeof entry !== 'object' || entry === null) return "entrée qui n'est pas un objet";
  const e = entry as Record<string, unknown>;

  if (!Number.isInteger(e.pertinence) || (e.pertinence as number) < 0 || (e.pertinence as number) > 10) return 'pertinence hors de 0 à 10';
  if (!isOneOf(NIVEAUX, e.niveau)) return 'niveau inconnu';
  if (!isOneOf(LANGUES, e.langue)) return 'langue inconnue';
  if (!isOneOf(EMPLOYEURS, e.employeur)) return "type d'employeur inconnu";
  if (!isOneOf(MODES_TRAVAIL, e.mode_travail)) return 'mode de travail inconnu';

  const annees = e.annees_experience ?? null;
  if (annees !== null && (!Number.isInteger(annees) || (annees as number) < 0 || (annees as number) > 40)) return "années d'expérience invalides";

  if (!Array.isArray(e.stack) || e.stack.length > 12) return 'stack invalide';
  const stack: string[] = [];
  for (const item of e.stack) {
    if (typeof item !== 'string' || item.length > 40 || SUSPICIOUS.test(item)) return 'stack invalide';
    const name = item.replace(/\s+/g, ' ').trim();
    if (name && !stack.some((s) => s.toLowerCase() === name.toLowerCase())) stack.push(name);
  }

  if (typeof e.resume !== 'string') return 'résumé absent';
  const resume = e.resume.replace(/\s+/g, ' ').trim();
  if (resume.length < 20 || resume.length > 700) return 'résumé de longueur anormale';
  if (SUSPICIOUS.test(resume)) return 'résumé contenant un lien, une adresse ou du balisage';

  // Intitulé traduit : gardé seulement pour une fiche en anglais, s'il est plausible et différent.
  // Sinon l'intitulé d'origine reste affiché ; ce champ ne fait jamais rejeter la fiche.
  const intitule = typeof e.intitule === 'string' ? e.intitule.replace(/\s+/g, ' ').trim() : '';
  const keepTitle = translateTitle && intitule.length >= 2 && intitule.length <= 160 && !SUSPICIOUS.test(intitule) && intitule.toLowerCase() !== originalTitle.trim().toLowerCase();

  // Le niveau n'est retenu que s'il s'appuie sur une citation retrouvée dans l'annonce.
  const preuveNiveau = e.niveau === 'non_precise' ? null : verifyEvidence(e.preuve_niveau, sentText);
  const unproven = e.niveau !== 'non_precise' && preuveNiveau === null;

  return {
    model,
    pertinence: e.pertinence as number,
    niveau: unproven ? 'non_precise' : e.niveau,
    preuveNiveau,
    ...(unproven ? { niveauNonProuve: e.niveau as Exclude<AiAssessment['niveau'], 'non_precise'> } : {}),
    anneesExperience: annees as number | null,
    langue: e.langue,
    employeur: e.employeur,
    stack: stack.slice(0, 6),
    modeTravail: e.mode_travail,
    // Sans preuve du niveau, le résumé ne doit pas affirmer que le poste est junior.
    resume: unproven ? withoutJuniorClaim(resume) : resume,
    ...(keepTitle ? { intitule } : {}),
  };
}

export interface ParsedAssessments {
  /** Évaluations valides, par identifiant d'offre du lot. */
  valid: Map<string, AiAssessment>;
  /** Ce qui a été écarté et pourquoi : affiché dans le résumé d'exécution. */
  rejected: string[];
}

/**
 * Lit la réponse du modèle. Rien n'est supposé fiable : JSON illisible, identifiant inconnu ou en
 * double, valeur hors bornes ou hors liste. Une offre sans évaluation valide reste sur les mots-clés.
 * `sentTexts` : identifiant court → texte de l'annonce tel qu'envoyé, pour vérifier les citations.
 */
/** Ce qu'il faut savoir de chaque offre envoyée pour contrôler sa fiche. */
export interface SentOffer {
  /** Intitulé et description tels qu'envoyés, pour vérifier les citations. */
  text: string;
  title: string;
  /** Fiche en anglais : l'intitulé traduit est attendu. */
  translateTitle: boolean;
}

export function parseAssessments(text: string, sentTexts: ReadonlyMap<string, string | SentOffer>, model: string): ParsedAssessments {
  const expectedIds = [...sentTexts.keys()];
  const valid = new Map<string, AiAssessment>();
  const rejected: string[] = [];

  // Certains modèles entourent le JSON de texte ou de ``` : on prend de la première accolade à la dernière.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let data: unknown;
  try {
    data = JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
  } catch {
    return { valid, rejected: ['réponse qui n’est pas du JSON'] };
  }
  const entries = (data as { offres?: unknown } | null)?.offres;
  if (!Array.isArray(entries)) return { valid, rejected: ['réponse sans liste « offres »'] };

  const expected = new Set(expectedIds);
  const duplicated = new Set<string>();
  for (const entry of entries) {
    const id = (entry as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !expected.has(id)) {
      rejected.push('identifiant inconnu');
      continue;
    }
    if (valid.has(id) || duplicated.has(id)) {
      // Deux fiches pour la même offre : on ne sait pas laquelle croire.
      valid.delete(id);
      duplicated.add(id);
      rejected.push(`${id} : identifiant en double`);
      continue;
    }
    const sent = sentTexts.get(id) ?? '';
    const offer: SentOffer = typeof sent === 'string' ? { text: sent, title: sent.split('\n')[0] ?? '', translateTitle: false } : sent;
    const result = validateEntry(entry, model, offer.text, offer.title, offer.translateTitle);
    if (typeof result === 'string') rejected.push(`${id} : ${result}`);
    else valid.set(id, result);
  }
  for (const id of expectedIds) {
    if (!valid.has(id) && !rejected.some((reason) => reason.startsWith(`${id} :`))) rejected.push(`${id} : absente de la réponse`);
  }
  return { valid, rejected };
}
