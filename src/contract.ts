import { normalizeText } from './score.js';

/** Coupe sur un mot entier, jamais au milieu : au pire, le premier mot est gardé tel quel. */
export function truncateWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const lastSpace = clean.slice(0, max + 1).lastIndexOf(' ');
  const kept = lastSpace > 0 ? clean.slice(0, lastSpace) : clean.split(' ')[0]!;
  return kept.length < clean.length ? `${kept.replace(/[\s,;:(–-]+$/, '')}…` : kept;
}

const CONTRACT_LABELS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'CDI', pattern: /tillsvidare|tills vidare|\bpermanent\b|\bcdi\b|fast anstallning|indefinite/ },
  { label: 'CDD', pattern: /visstid|tidsbegransad|vikariat|fixed[\s-]?term|temporary|\bcdd\b|\bcontract\b/ },
  { label: 'Temps plein', pattern: /full[\s_-]?time|heltid|temps plein/ },
  { label: 'Temps partiel', pattern: /part[\s_-]?time|deltid|temps partiel/ },
  { label: 'Stage', pattern: /\bintern(ship)?\b|praktik|\bstage\b/ },
  { label: "Job d'été", pattern: /sommarjobb|feriejobb/ },
  { label: 'Emploi à la demande', pattern: /behovsanstallning/ },
];

/** Durée limitée telle que JobTech l'exprime : « 6 månader eller längre », « 12 månader – upp till 2 år »… */
const DURATION = /\d+\s*(dagar|manader|ar)\b[^–|]*(?:[–-]\s*upp till\s*\d+\s*(dagar|manader|ar))?/;

function durationInFrench(duration: string): string {
  return duration
    .replace(/\s*[–-]\s*upp till\s*/, ' à ')
    .replace(/\s*eller langre/, ' ou plus')
    .replace(/manader/g, 'mois')
    .replace(/dagar/g, 'jours')
    .replace(/\bar\b/g, 'ans')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Étiquettes de contrat en français à partir du libellé de la source
 * (« Vanlig anställning – Tills vidare – Heltid », « FullTime », « Permanent »…).
 * Un libellé inconnu est gardé tel quel, raccourci sur un mot entier.
 */
export function contractTags(contractType: string | null): string[] {
  if (!contractType?.trim()) return [];
  const text = normalizeText(contractType);
  const tags = CONTRACT_LABELS.filter(({ pattern }) => pattern.test(text)).map(({ label }) => label);

  // Une durée chiffrée sans « tills vidare » est un contrat à durée déterminée.
  const duration = DURATION.exec(text)?.[0];
  if (duration && !tags.includes('CDI')) {
    const label = `CDD ${durationInFrench(duration)}`;
    const index = tags.indexOf('CDD');
    if (index === -1) tags.unshift(label);
    else tags[index] = label;
  }

  return tags.length > 0 ? tags : [truncateWords(contractType, 40)];
}
