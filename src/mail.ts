import { aiConfig } from '../config/ai.js';
import { thresholds } from '../config/scoring.js';
import { contractTags, truncateWords } from './contract.js';
import { describeAi, describeSource, type RunStats } from './report.js';
import type { AiAssessment, AiReport, Area, Block, ScoredJob, SourceReport } from './types.js';

export interface MailInput {
  date: Date;
  /** Offres retenues et jamais envoyées. */
  jobs: ScoredJob[];
  sources: SourceReport[];
  stats: RunStats;
  /** Bilan de l'étage IA, ou null quand il n'a pas tourné. */
  ai: AiReport | null;
}

export interface OutgoingMail {
  subject: string;
  html: string;
  text: string;
}

const BLOCKS: Array<{ block: Block; title: string; color: string }> = [
  { block: 'top', title: 'À voir en premier', color: '#15803d' },
  { block: 'aRegarder', title: 'À regarder', color: '#1d4ed8' },
  { block: 'limite', title: 'Limite', color: '#6b7280' },
];

const AREAS: Array<{ area: Area; title: string }> = [
  { area: 'bordeaux', title: 'Bordeaux' },
  { area: 'stockholm', title: 'Stockholm' },
];

const WARNING_FLAGS = new Set(['suédois requis', 'télétravail complet']);
const EXCERPT_LENGTH = 260;
const FONT = 'font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif';

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Début de la description, coupé sur un mot entier. Sert de repli tant que l'IA n'a pas résumé l'offre. */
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

function tagHtml(label: string, background: string, color: string): string {
  return `<span style="display:inline-block;margin:0 4px 4px 0;padding:1px 7px;border-radius:9px;background:${background};color:${color};font-size:12px;white-space:nowrap">${escapeHtml(label)}</span>`;
}

const GREY: [string, string] = ['#f3f4f6', '#374151'];
const ORANGE: [string, string] = ['#ffedd5', '#9a3412'];
const GREEN: [string, string] = ['#dcfce7', '#14532d'];
const BLUE: [string, string] = ['#dbeafe', '#1e3a8a'];

const NIVEAU_LABELS: Record<AiAssessment['niveau'], [string, [string, string]] | null> = {
  junior_accepte: ['junior accepté', GREEN],
  intermediaire: ['intermédiaire', GREY],
  senior: ['senior', ORANGE],
  non_precise: null,
};
const LANGUE_LABELS: Record<AiAssessment['langue'], [string, [string, string]] | null> = {
  anglais_suffisant: ['anglais suffisant', GREEN],
  suedois_requis: ['suédois requis', ORANGE],
  suedois_apprecie: ['suédois apprécié', GREY],
  francais: ['français', GREY],
  non_precise: null,
};
const EMPLOYEUR_LABELS: Record<AiAssessment['employeur'], [string, [string, string]] | null> = {
  entreprise_finale: ['entreprise finale', GREY],
  esn: ['ESN', GREY],
  cabinet_placement: ['cabinet de placement', GREY],
  non_precise: null,
};
const MODE_LABELS: Record<AiAssessment['modeTravail'], [string, [string, string]] | null> = {
  sur_site: ['sur site', GREY],
  hybride: ['hybride', GREY],
  teletravail_complet: ['télétravail complet', ORANGE],
  non_precise: null,
};

/**
 * Étiquettes de l'offre quand l'IA l'a notée : union des deux lectures. Les signaux d'alerte vus
 * par les mots-clés (« senior », « suédois requis », « télétravail complet ») restent affichés même
 * si l'IA répond « non précisé » ou autre chose ; ils ne sont simplement pas répétés.
 */
function aiTags(job: ScoredJob, ai: AiAssessment): string[] {
  const tags = ai.stack.map((name) => tagHtml(name, ...BLUE));
  const labelled: Array<[string, [string, string]] | null> = [NIVEAU_LABELS[ai.niveau], LANGUE_LABELS[ai.langue], MODE_LABELS[ai.modeTravail], EMPLOYEUR_LABELS[ai.employeur]];
  if (ai.anneesExperience !== null && ai.anneesExperience > 0) labelled.splice(1, 0, [plural(ai.anneesExperience, 'an exigé', 'ans exigés'), GREY]);

  const shown = new Set(labelled.flatMap((entry) => (entry ? [entry[0]] : [])));
  const keywordSignals = [job.seniorTitle ? 'senior' : null, ...job.flags.filter((flag) => WARNING_FLAGS.has(flag))];
  for (const signal of keywordSignals) {
    if (signal && !shown.has(signal)) labelled.push([signal, ORANGE]);
  }
  for (const entry of labelled) if (entry) tags.push(tagHtml(entry[0], ...entry[1]));
  return tags;
}

function tagsOf(job: ScoredJob): string {
  const tags = job.ai ? aiTags(job, job.ai) : job.tags.map((tag) => tagHtml(tag, ...BLUE));
  for (const contract of contractTags(job.contractType)) tags.push(tagHtml(contract, ...GREY));
  if (job.salary) tags.push(tagHtml(truncateWords(job.salary, 60), ...GREEN));
  if (!job.ai) {
    for (const flag of job.flags) tags.push(tagHtml(flag, ...(WARNING_FLAGS.has(flag) ? ORANGE : GREY)));
  }
  return tags.join('');
}

/** Score de base (mots-clés) et score de l'IA, toujours affichés ensemble pour comparer. */
export function scoreLine(job: ScoredJob): string {
  const base = `Score de base : ${job.score}`;
  if (!job.ai) return `${base} · Score IA : non noté`;
  const note = job.aiNote ?? job.ai.pertinence;
  const details = [
    job.aiCapReason ? `${job.ai.pertinence} avant plafond : ${job.aiCapReason}` : null,
    job.aiTopExclusion ? `hors premier bloc : ${job.aiTopExclusion}` : null,
  ].filter(Boolean);
  return `${base} · Score IA : ${note}/10${details.length ? ` (${details.join(' ; ')})` : ''}`;
}

/** Intitulé affiché : traduit en anglais pour Stockholm quand l'IA l'a fourni, sinon celui de l'annonce. */
export const displayTitle = (job: ScoredJob) => (job.area === 'stockholm' && job.ai?.intitule ? job.ai.intitule : job.title);

/** Ordre dans un bloc : les offres notées par l'IA d'abord, par pertinence, puis par score de mots-clés. */
const byRelevance = (a: ScoredJob, b: ScoredJob) => (b.aiNote ?? -1) - (a.aiNote ?? -1) || b.score - a.score;

/** Intitulé cliquable. Seuls les liens http(s) deviennent des liens. */
function titleHtml(job: ScoredJob, size: number): string {
  const style = `font-size:${size}px;font-weight:600`;
  return /^https?:\/\//i.test(job.url)
    ? `<a href="${escapeHtml(job.url)}" style="color:#1d4ed8;text-decoration:none;${style}">${escapeHtml(displayTitle(job))}</a>`
    : `<span style="${style}">${escapeHtml(displayTitle(job))}</span>`;
}

/** Mentions discrètes : intitulé d'origine quand il a été traduit, autres intitulés de la même annonce. */
const otherTitlesOf = (job: ScoredJob) =>
  [
    displayTitle(job) !== job.title ? `intitulé d'origine : ${escapeHtml(job.title)}` : null,
    job.otherTitles?.length ? `aussi publiée sous : ${escapeHtml(job.otherTitles.join(' ; '))}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

const SCORE_STYLE = 'color:#111827;font-size:13px;font-weight:600';

const placeOf = (job: ScoredJob) => `${escapeHtml(job.company ?? 'Entreprise non précisée')} · ${escapeHtml(truncateWords(job.location, 60))}`;

/** Format compact du bloc « Limite » : une ligne par offre, sans étiquettes ni extrait. */
function compactJobHtml(job: ScoredJob): string {
  const others = otherTitlesOf(job);
  return `<tr><td style="padding:6px 0;border-bottom:1px solid #f3f4f6;font-size:14px;line-height:1.4">
${titleHtml(job, 14)} <span style="color:#374151">— ${placeOf(job)}</span> <span style="${SCORE_STYLE};white-space:nowrap">· ${escapeHtml(scoreLine(job))}</span>${others ? ` <span style="color:#9ca3af;font-size:12px">· ${others}</span>` : ''}
</td></tr>`;
}

function jobHtml(job: ScoredJob): string {
  const title = titleHtml(job, 16);
  // Citation de l'annonce qui justifie le niveau, dans sa langue d'origine.
  const evidence = job.ai?.preuveNiveau
    ? `<div style="margin-top:3px;color:#6b7280;font-size:12px;line-height:1.4">Niveau, d'après l'annonce : «&nbsp;${escapeHtml(job.ai.preuveNiveau)}&nbsp;»</div>`
    : '';
  const summary = job.ai?.resume
    ? `<div style="margin-top:4px;color:#111827;font-size:14px;line-height:1.4">${escapeHtml(job.ai.resume)}</div>${evidence}`
    : job.description.trim()
      ? `<div style="margin-top:4px;color:#4b5563;font-size:14px;line-height:1.4;font-style:italic">${escapeHtml(excerpt(job.description))}</div>${evidence}`
      : evidence;
  const tags = tagsOf(job);
  const others = otherTitlesOf(job);
  return `<tr><td style="padding:12px 0;border-bottom:1px solid #e5e7eb">
${title}
${others ? `<div style="margin-top:1px;color:#9ca3af;font-size:12px">${others}</div>` : ''}
<div style="margin-top:2px;color:#374151;font-size:14px">${placeOf(job)}</div>
<div style="margin-top:4px;${SCORE_STYLE}">${escapeHtml(scoreLine(job))}</div>
${tags ? `<div style="margin-top:6px">${tags}</div>` : ''}
${summary}
<div style="margin-top:6px;color:#6b7280;font-size:12px">Détail du score de base : ${escapeHtml(job.reasons.join(', ') || 'aucune règle')} · via ${escapeHtml(job.source)}${job.ai ? ` · ${escapeHtml(job.ai.model)}` : ''}</div>
</td></tr>`;
}

function blocksHtml(jobs: ScoredJob[]): string {
  const sections: string[] = [];
  for (const { block, title, color } of BLOCKS) {
    const inBlock = jobs.filter((job) => job.block === block).sort(byRelevance);
    if (inBlock.length === 0) continue;
    sections.push(
      `<tr><td style="padding:24px 0 4px"><div style="font-size:19px;font-weight:700;color:${color};border-bottom:2px solid ${color};padding-bottom:4px">${title} (${inBlock.length})</div></td></tr>`,
    );
    for (const { area, title: areaTitle } of AREAS) {
      const inArea = inBlock.filter((job) => job.area === area);
      if (inArea.length === 0) continue;
      sections.push(
        `<tr><td style="padding:12px 0 0;font-size:13px;font-weight:700;color:#374151;text-transform:uppercase;letter-spacing:.04em">${areaTitle} (${inArea.length})</td></tr>`,
      );
      sections.push(...inArea.map(block === 'limite' ? compactJobHtml : jobHtml));
    }
  }
  return sections.join('\n');
}

function footerLines(input: MailInput): string[] {
  const { stats } = input;
  const when = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(input.date);
  const lines: string[] = [`Exécution du ${when.replace(' ', ' à ')} (heure de Paris).`];
  for (const source of input.sources) {
    lines.push(`${source.name} : ${describeSource(source)}`);
    if (source.apiCalls && source.status !== 'skipped') lines.push(`  appels ${source.name} : ${source.apiCalls.used} / ${source.apiCalls.max}`);
    for (const warning of source.warnings) lines.push(`  ⚠ ${warning}`);
  }
  lines.push(
    `${stats.collected} offres collectées, ${stats.duplicates} doublons fusionnés, ` +
      `${stats.excluded} exclues sur l'intitulé, ${stats.ineligible} sans stack ni intitulé de développeur, ${stats.belowThreshold} sous le seuil.`,
  );
  lines.push(`Offres déjà connues écartées : ${stats.alreadySent}.`);
  lines.push(`Seuils par mots-clés : à voir en premier ≥ ${thresholds.top}, à regarder ≥ ${thresholds.aRegarder}, limite ≥ ${thresholds.limite}.`);
  if (input.jobs.some((job) => job.ai) || stats.aiDropped > 0) {
    const t = aiConfig.thresholds;
    lines.push(`Seuils de l'IA (note sur 10) : à voir en premier ≥ ${t.top}, à regarder ≥ ${t.aRegarder}, limite ≥ ${t.limite} ; note plafonnée à ${aiConfig.cap.maxNote} si suédois requis, senior ou ${aiConfig.cap.minYears} ans d'expérience et plus.`);
  }
  if (stats.aiDropped > 0) lines.push(`${plural(stats.aiDropped, 'offre écartée', 'offres écartées')} par l'IA (note inférieure à ${aiConfig.thresholds.limite}).`);
  lines.push(...describeAi(input.ai));
  return lines;
}

function textOf(input: MailInput, subject: string): string {
  const lines = [subject, ''];
  for (const { block, title } of BLOCKS) {
    const inBlock = input.jobs.filter((job) => job.block === block).sort(byRelevance);
    if (inBlock.length === 0) continue;
    lines.push(`== ${title} (${inBlock.length}) ==`);
    for (const { area, title: areaTitle } of AREAS) {
      for (const job of inBlock.filter((j) => j.area === area)) {
        lines.push(`[${areaTitle}] ${displayTitle(job)} — ${job.company ?? '?'} (${job.location}) · ${scoreLine(job)}`, `  ${job.url}`);
      }
    }
    lines.push('');
  }
  return [...lines, '--', ...footerLines(input)].join('\n');
}

export function renderMail(input: MailInput): OutgoingMail {
  const subject = subjectOf(input.jobs);
  const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'Europe/Paris' }).format(input.date);
  const body = input.jobs.length > 0 ? blocksHtml(input.jobs) : `<tr><td style="padding:24px 0;color:#374151">Aucune nouvelle offre retenue aujourd'hui.</td></tr>`;
  const footer = footerLines(input)
    .map((line) => `<div${line.startsWith('  ') ? ' style="padding-left:14px"' : ''}>${escapeHtml(line.trim())}</div>`)
    .join('\n');

  const html = `<!doctype html>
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
  return { subject, html, text: textOf(input, subject) };
}
