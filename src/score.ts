import { flagRules, rules, thresholds, titleExclusions } from '../config/scoring.js';
import type { Block, Job, ScoredJob } from './types.js';

/** Minuscules, sans accents : les motifs de config/scoring.ts sont écrits pour ce format. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Score maximal d'une offre plafonnée : le haut du bloc « Limite ». */
const CAPPED_SCORE = thresholds.aRegarder - 1;

function blockOf(score: number): Block | null {
  if (score >= thresholds.top) return 'top';
  if (score >= thresholds.aRegarder) return 'aRegarder';
  if (score >= thresholds.limite) return 'limite';
  return null;
}

export function scoreJob(job: Job): ScoredJob {
  const title = normalizeText(job.title);
  const full = `${title}\n${normalizeText(job.description)}`;

  const excluded = titleExclusions.some((pattern) => pattern.test(title));

  const fired = rules.filter((rule) => rule.pattern.test(rule.scope === 'title' ? title : full));
  const seniorTitle = fired.some((rule) => rule.role === 'senior-title');
  const otherTechTitle = fired.some((rule) => rule.role === 'other-tech-title');
  const eligible = fired.some((rule) => rule.role === 'entry');

  let score = 0;
  const reasons: string[] = [];
  const tags: string[] = [];
  for (const rule of fired) {
    // Un intitulé senior l'emporte sur un « junior » trouvé seulement dans la description.
    if (rule.role === 'junior' && seniorTitle && !rule.pattern.test(title)) {
      reasons.push(`${rule.label} (annulé : intitulé senior)`);
      continue;
    }
    score += rule.weight;
    reasons.push(rule.weight === 0 ? rule.label : `${rule.label} (${rule.weight > 0 ? '+' : ''}${rule.weight})`);
    if (rule.tag) tags.push(rule.tag);
  }

  if ((seniorTitle || otherTechTitle) && score > CAPPED_SCORE) {
    const why = [seniorTitle ? 'senior' : null, otherTechTitle ? 'autre techno' : null].filter(Boolean).join(', ');
    reasons.push(`Plafonné à ${CAPPED_SCORE} au lieu de ${score} (intitulé ${why})`);
    score = CAPPED_SCORE;
  }

  const flags = flagRules.filter((f) => f.pattern.test(full)).map((f) => f.flag);
  const block = excluded || !eligible ? null : blockOf(score);

  return { ...job, score, reasons, tags, flags, excluded, seniorTitle, eligible, block };
}
