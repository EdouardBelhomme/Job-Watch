/** Tag chips of a detailed mail row: stack, level, language, work mode, contract, salary, flags. */
import type { LanguageRequirement, Seniority, WorkMode } from '../ai/schema.js';
import { escapeHtml } from '../lib/html.js';
import { truncateWords } from '../lib/text.js';
import type { AiAssessment, Flag, ScoredJob } from '../types.js';
import { formatContractLabels } from './contract.js';
import {
  EMPLOYER_LABELS,
  FLAG_LABELS,
  LANGUAGE_LABELS,
  SENIORITY_LABELS,
  WORK_MODE_LABELS,
  plural,
} from './labels.js';

type Palette = readonly [background: string, color: string];

type Chip = readonly [label: string, palette: Palette];

const GREY: Palette = ['#f3f4f6', '#374151'];
const ORANGE: Palette = ['#ffedd5', '#9a3412'];
const GREEN: Palette = ['#dcfce7', '#14532d'];
const BLUE: Palette = ['#dbeafe', '#1e3a8a'];

const SALARY_MAX_LENGTH = 60;

/** Flags that are warnings rather than information. */
const WARNING_FLAGS = new Set<Flag>(['swedish-required', 'full-remote']);

const SENIORITY_PALETTES: Record<Seniority, Palette> = {
  junior_ok: GREEN,
  mid: GREY,
  senior: ORANGE,
  unspecified: GREY,
};

const LANGUAGE_PALETTES: Record<LanguageRequirement, Palette> = {
  english_ok: GREEN,
  swedish_required: ORANGE,
  swedish_preferred: GREY,
  french: GREY,
  unspecified: GREY,
};

const WORK_MODE_PALETTES: Record<WorkMode, Palette> = {
  onsite: GREY,
  hybrid: GREY,
  full_remote: ORANGE,
  unspecified: GREY,
};

function chipHtml([label, [background, color]]: Chip): string {
  return `<span style="display:inline-block;margin:0 4px 4px 0;padding:1px 7px;border-radius:9px;background:${background};color:${color};font-size:12px;white-space:nowrap">${escapeHtml(label)}</span>`;
}

function chipOf(label: string | null, palette: Palette): Chip | null {
  return label === null ? null : [label, palette];
}

function flagChip(flag: Flag): Chip {
  return [FLAG_LABELS[flag], WARNING_FLAGS.has(flag) ? ORANGE : GREY];
}

function keywordWarnings(job: ScoredJob): string[] {
  const warnings = job.flags
    .filter((flag) => WARNING_FLAGS.has(flag))
    .map((flag) => FLAG_LABELS[flag]);
  return job.seniorTitle ? ['senior', ...warnings] : warnings;
}

/**
 * Chips of an AI-rated job: the union of both readings. Warnings seen by keywords ("senior",
 * fluent Swedish, fully remote) stay visible even when the AI answers otherwise; they are just
 * not repeated.
 */
function aiChips(job: ScoredJob, ai: AiAssessment): Chip[] {
  const labelled = [
    chipOf(SENIORITY_LABELS[ai.seniority], SENIORITY_PALETTES[ai.seniority]),
    chipOf(LANGUAGE_LABELS[ai.language], LANGUAGE_PALETTES[ai.language]),
    chipOf(WORK_MODE_LABELS[ai.workMode], WORK_MODE_PALETTES[ai.workMode]),
    chipOf(EMPLOYER_LABELS[ai.employerType], GREY),
  ];
  if (ai.yearsRequired !== null && ai.yearsRequired > 0) {
    labelled.splice(1, 0, [plural(ai.yearsRequired, 'an exigé', 'ans exigés'), GREY]);
  }
  const chips = labelled.filter((chip): chip is Chip => chip !== null);
  const shown = new Set(chips.map(([label]) => label));
  const missing = keywordWarnings(job).filter((warning) => !shown.has(warning));
  return [...chips, ...missing.map((warning): Chip => [warning, ORANGE])];
}

/** Without AI, the keyword tags and every flag are shown. */
export function tagsHtml(job: ScoredJob): string {
  const stack = job.ai ? job.ai.stack : job.tags;
  const chips: Chip[] = stack.map((name): Chip => [name, BLUE]);
  if (job.ai) chips.push(...aiChips(job, job.ai));
  for (const contract of formatContractLabels(job.contractType)) chips.push([contract, GREY]);
  if (job.salary) chips.push([truncateWords(job.salary, SALARY_MAX_LENGTH), GREEN]);
  if (!job.ai) chips.push(...job.flags.map(flagChip));
  return chips.map(chipHtml).join('');
}
