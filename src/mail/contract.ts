/**
 * Contract labels in French, from the label given by the source ("Vanlig anställning – Tills
 * vidare – Heltid", "FullTime", "Permanent"…).
 */
import { normalizeText, truncateWords } from '../lib/text.js';

const CONTRACT_LABELS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'CDI', pattern: /tillsvidare|tills vidare|\bpermanent\b|\bcdi\b/ },
  { label: 'CDD', pattern: /visstid|tidsbegransad|vikariat|fixed[\s-]?term|temporary|\bcdd\b/ },
  { label: 'Temps plein', pattern: /full[\s_-]?time|heltid|temps plein/ },
  { label: 'Temps partiel', pattern: /part[\s_-]?time|deltid|temps partiel/ },
  { label: 'Stage', pattern: /\bintern(ship)?\b|praktik|\bstage\b/ },
  { label: "Job d'été", pattern: /sommarjobb|feriejobb/ },
  { label: 'Emploi à la demande', pattern: /behovsanstallning/ },
];

/** Duration as JobTech writes it: "6 månader eller längre", "12 månader – upp till 2 år"… */
const DURATION = /\d+\s*(dagar|manader|ar)\b[^–|]*(?:[–-]\s*upp till\s*\d+\s*(dagar|manader|ar))?/;

const UNKNOWN_LABEL_MAX_LENGTH = 40;

function translateDuration(duration: string): string {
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
 * "CDI" only for "tills vidare" or "permanent", "CDD" only when the source says so. A duration
 * without "tills vidare" is shown as is ("6 mois ou plus") rather than as a CDD: on Platsbanken it
 * often covers a trial period before a permanent position. An unknown label is kept, shortened
 * on a whole word.
 */
export function formatContractLabels(contractType: string | null): string[] {
  if (!contractType?.trim()) return [];
  const text = normalizeText(contractType);
  const labels = CONTRACT_LABELS.filter(({ pattern }) => pattern.test(text)).map(
    ({ label }) => label,
  );
  const duration = DURATION.exec(text)?.[0];
  if (duration && !labels.includes('CDI')) {
    const french = translateDuration(duration);
    const index = labels.indexOf('CDD');
    if (index === -1) labels.unshift(french);
    else labels[index] = `CDD ${french}`;
  }
  return labels.length > 0 ? labels : [truncateWords(contractType, UNKNOWN_LABEL_MAX_LENGTH)];
}
