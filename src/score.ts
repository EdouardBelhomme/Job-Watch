import { flagRules, rules, titleExclusions } from '../config/scoring.js';
import type { Job, ScoredJob } from './types.js';

/** Minuscules, sans accents : les motifs de config/scoring.ts sont écrits pour ce format. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function scoreJob(job: Job): ScoredJob {
  const title = normalizeText(job.title);
  const full = `${title}\n${normalizeText(job.description)}`;

  const excluded = titleExclusions.some((pattern) => pattern.test(title));

  let score = 0;
  const reasons: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(rule.scope === 'title' ? title : full)) {
      score += rule.weight;
      reasons.push(`${rule.label} (${rule.weight > 0 ? '+' : ''}${rule.weight})`);
    }
  }

  const flags = flagRules.filter((f) => f.pattern.test(full)).map((f) => f.flag);

  return { ...job, score, reasons, flags, excluded };
}
