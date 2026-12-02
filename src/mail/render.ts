/** HTML and plain-text rendering of the daily digest mail, written in French. */
import { escapeHtml } from '../lib/html.js';
import { truncateWords } from '../lib/text.js';
import { compareByRelevance } from '../score.js';
import type {
  AiAssessment,
  AiReport,
  Area,
  Block,
  RunStats,
  ScoredJob,
  SourceReport,
} from '../types.js';
import { footerLines } from './footer.js';
import {
  AREA_TITLES,
  BLOCK_TITLES,
  TOP_EXCLUSION_LABELS,
  formatCapReason,
  plural,
} from './labels.js';
import { tagsHtml } from './tags.js';

export interface MailInput {
  date: Date;
  /** Jobs kept and never sent before. */
  jobs: ScoredJob[];
  sources: SourceReport[];
  stats: RunStats;
  /** Outcome of the AI stage, or null when it did not run. */
  ai: AiReport | null;
}

export interface OutgoingMail {
  subject: string;
  html: string;
  text: string;
}

const BLOCKS: Block[] = ['top', 'review', 'borderline'];
const BLOCK_COLORS: Record<Block, string> = {
  top: '#15803d',
  review: '#1d4ed8',
  borderline: '#6b7280',
};
const AREAS: Area[] = ['bordeaux', 'stockholm'];

const EXCERPT_LENGTH = 260;
const LOCATION_MAX_LENGTH = 60;
const FONT = 'font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif';
const SCORE_STYLE = 'color:#111827;font-size:13px;font-weight:600';
const DAY_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'full',
  timeZone: 'Europe/Paris',
});

/** Beginning of the description, cut on a whole word: the fallback when the AI gave no summary. */
export function excerpt(description: string, max = EXCERPT_LENGTH): string {
  return truncateWords(description, max);
}

export function subjectOf(jobs: ScoredJob[]): string {
  const inArea = (area: Area) => jobs.filter((job) => job.area === area).length;
  const top = jobs.filter((job) => job.block === 'top').length;
  return [
    plural(jobs.length, 'offre', 'offres'),
    `${inArea('bordeaux')} Bordeaux, ${inArea('stockholm')} Stockholm`,
    plural(top, 'très pertinente', 'très pertinentes'),
  ].join(' – ');
}

function ratingDetails(job: ScoredJob, ai: AiAssessment): string[] {
  const details: string[] = [];
  if (job.aiCapReasons?.length) {
    const reasons = job.aiCapReasons.map((reason) => formatCapReason(reason, ai.yearsRequired));
    details.push(`${ai.relevance} avant plafond : ${reasons.join(', ')}`);
  }
  if (job.topExclusions?.length) {
    const exclusions = job.topExclusions.map((exclusion) => TOP_EXCLUSION_LABELS[exclusion]);
    details.push(`hors premier bloc : ${exclusions.join(', ')}`);
  }
  return details;
}

/** Keyword score and AI rating, always shown together so they can be compared. */
export function scoreLine(job: ScoredJob): string {
  const base = `Score de base : ${job.score}`;
  if (!job.ai) return `${base} · Score IA : non noté`;
  const details = ratingDetails(job, job.ai);
  const suffix = details.length > 0 ? ` (${details.join(' ; ')})` : '';
  return `${base} · Score IA : ${job.aiRating ?? job.ai.relevance}/10${suffix}`;
}

/** Title shown: translated into English for Stockholm when the AI gave one, else the ad's title. */
export function displayTitle(job: ScoredJob): string {
  return job.area === 'stockholm' && job.ai?.translatedTitle ? job.ai.translatedTitle : job.title;
}

/** Only http(s) links become links. */
function titleHtml(job: ScoredJob, size: number): string {
  const style = `font-size:${size}px;font-weight:600`;
  const title = escapeHtml(displayTitle(job));
  if (!/^https?:\/\//i.test(job.url)) return `<span style="${style}">${title}</span>`;
  return `<a href="${escapeHtml(job.url)}" style="color:#1d4ed8;text-decoration:none;${style}">${title}</a>`;
}

/** Original title when it was translated, and other titles of the same ad. */
function otherTitlesHtml(job: ScoredJob): string {
  const mentions: string[] = [];
  if (displayTitle(job) !== job.title) {
    mentions.push(`intitulé d'origine : ${escapeHtml(job.title)}`);
  }
  if (job.otherTitles?.length) {
    mentions.push(`aussi publiée sous : ${escapeHtml(job.otherTitles.join(' ; '))}`);
  }
  return mentions.join(' · ');
}

function placeHtml(job: ScoredJob): string {
  const company = escapeHtml(job.company ?? 'Entreprise non précisée');
  return `${company} · ${escapeHtml(truncateWords(job.location, LOCATION_MAX_LENGTH))}`;
}

/** Compact format of the borderline block: one line per job, without tags or summary. */
function compactRowHtml(job: ScoredJob): string {
  const others = otherTitlesHtml(job);
  const othersHtml = others ? ` <span style="color:#9ca3af;font-size:12px">· ${others}</span>` : '';
  return `<tr><td style="padding:6px 0;border-bottom:1px solid #f3f4f6;font-size:14px;line-height:1.4">
${titleHtml(job, 14)} <span style="color:#374151">— ${placeHtml(job)}</span> <span style="${SCORE_STYLE};white-space:nowrap">· ${escapeHtml(scoreLine(job))}</span>${othersHtml}
</td></tr>`;
}

/** Quote of the ad supporting the level, in its original language. */
function evidenceHtml(job: ScoredJob): string {
  const quote = job.ai?.seniorityEvidence;
  if (!quote) return '';
  return `<div style="margin-top:3px;color:#6b7280;font-size:12px;line-height:1.4">Niveau, d'après l'annonce : «&nbsp;${escapeHtml(quote)}&nbsp;»</div>`;
}

/** AI summary, or an italic excerpt of the description when there is none. */
function summaryHtml(job: ScoredJob): string {
  const evidence = evidenceHtml(job);
  if (job.ai?.summary) {
    return `<div style="margin-top:4px;color:#111827;font-size:14px;line-height:1.4">${escapeHtml(job.ai.summary)}</div>${evidence}`;
  }
  if (!job.description.trim()) return evidence;
  return `<div style="margin-top:4px;color:#4b5563;font-size:14px;line-height:1.4;font-style:italic">${escapeHtml(excerpt(job.description))}</div>${evidence}`;
}

function scoreDetailsHtml(job: ScoredJob): string {
  const reasons = escapeHtml(job.reasons.join(', ') || 'aucune règle');
  const model = job.ai ? ` · ${escapeHtml(job.ai.model)}` : '';
  return `<div style="margin-top:6px;color:#6b7280;font-size:12px">Détail du score de base : ${reasons} · via ${escapeHtml(job.source)}${model}</div>`;
}

function detailedRowHtml(job: ScoredJob): string {
  const others = otherTitlesHtml(job);
  const tags = tagsHtml(job);
  return `<tr><td style="padding:12px 0;border-bottom:1px solid #e5e7eb">
${titleHtml(job, 16)}
${others ? `<div style="margin-top:1px;color:#9ca3af;font-size:12px">${others}</div>` : ''}
<div style="margin-top:2px;color:#374151;font-size:14px">${placeHtml(job)}</div>
<div style="margin-top:4px;${SCORE_STYLE}">${escapeHtml(scoreLine(job))}</div>
${tags ? `<div style="margin-top:6px">${tags}</div>` : ''}
${summaryHtml(job)}
${scoreDetailsHtml(job)}
</td></tr>`;
}

function jobsInBlock(jobs: ScoredJob[], block: Block): ScoredJob[] {
  return jobs.filter((job) => job.block === block).sort(compareByRelevance);
}

/** Header of the block, then its jobs grouped by area, Bordeaux first. */
function blockRowsHtml(block: Block, jobs: ScoredJob[]): string[] {
  const color = BLOCK_COLORS[block];
  const rows = [
    `<tr><td style="padding:24px 0 4px"><div style="font-size:19px;font-weight:700;color:${color};border-bottom:2px solid ${color};padding-bottom:4px">${BLOCK_TITLES[block]} (${jobs.length})</div></td></tr>`,
  ];
  const renderRow = block === 'borderline' ? compactRowHtml : detailedRowHtml;
  for (const area of AREAS) {
    const inArea = jobs.filter((job) => job.area === area);
    if (inArea.length === 0) continue;
    rows.push(
      `<tr><td style="padding:12px 0 0;font-size:13px;font-weight:700;color:#374151;text-transform:uppercase;letter-spacing:.04em">${AREA_TITLES[area]} (${inArea.length})</td></tr>`,
      ...inArea.map(renderRow),
    );
  }
  return rows;
}

function bodyHtml(jobs: ScoredJob[]): string {
  if (jobs.length === 0) {
    return `<tr><td style="padding:24px 0;color:#374151">Aucune nouvelle offre retenue aujourd'hui.</td></tr>`;
  }
  return BLOCKS.flatMap((block) => {
    const inBlock = jobsInBlock(jobs, block);
    return inBlock.length > 0 ? blockRowsHtml(block, inBlock) : [];
  }).join('\n');
}

function footerHtml(lines: string[]): string {
  return lines
    .map((line) => {
      const indent = line.startsWith('  ') ? ' style="padding-left:14px"' : '';
      return `<div${indent}>${escapeHtml(line.trim())}</div>`;
    })
    .join('\n');
}

function pageHtml(subject: string, day: string, body: string, footer: string): string {
  return `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border-radius:8px;${FONT};color:#111827"><tr><td style="padding:20px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td>
<div style="font-size:22px;font-weight:700">${escapeHtml(subject)}</div>
<div style="margin-top:2px;color:#6b7280;font-size:13px">Veille du ${escapeHtml(day)}</div>
</td></tr>
${body}
<tr><td style="padding:24px 0 0;color:#6b7280;font-size:12px;line-height:1.5">
<div style="font-weight:700;margin-bottom:4px">Détails techniques</div>
${footer}
</td></tr>
</table>
</td></tr></table>
</td></tr></table>
</body>
</html>
`;
}

function textJobLines(job: ScoredJob): string[] {
  const place = `${job.company ?? '?'} (${job.location})`;
  return [
    `[${AREA_TITLES[job.area]}] ${displayTitle(job)} — ${place} · ${scoreLine(job)}`,
    `  ${job.url}`,
  ];
}

function textOf(jobs: ScoredJob[], subject: string, footer: string[]): string {
  const lines = [subject, ''];
  for (const block of BLOCKS) {
    const inBlock = jobsInBlock(jobs, block);
    if (inBlock.length === 0) continue;
    lines.push(`== ${BLOCK_TITLES[block]} (${inBlock.length}) ==`);
    for (const area of AREAS) {
      lines.push(...inBlock.filter((job) => job.area === area).flatMap(textJobLines));
    }
    lines.push('');
  }
  return [...lines, '--', ...footer].join('\n');
}

export function renderMail(input: MailInput): OutgoingMail {
  const subject = subjectOf(input.jobs);
  const aiUsed = input.jobs.some((job) => job.ai);
  const footer = footerLines({ ...input, aiUsed });
  const day = DAY_FORMAT.format(input.date);
  const html = pageHtml(subject, day, bodyHtml(input.jobs), footerHtml(footer));
  return { subject, html, text: textOf(input.jobs, subject, footer) };
}
