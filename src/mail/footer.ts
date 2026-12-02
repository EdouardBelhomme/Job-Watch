/** Technical footer of the mail: sources, counts, thresholds and the outcome of the AI stage. */
import { aiConfig } from '../../config/ai.js';
import { thresholds } from '../../config/scoring.js';
import type { AiReport, RunStats, SourceReport } from '../types.js';
import { SKIP_LABELS, plural } from './labels.js';

export interface FooterInput {
  date: Date;
  sources: SourceReport[];
  stats: RunStats;
  ai: AiReport | null;
  /** Whether at least one job was rated by the AI, which adds the AI thresholds. */
  aiUsed: boolean;
}

const RUN_TIME_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
});

export function describeSource(report: SourceReport): string {
  switch (report.status) {
    case 'ok':
      return `${report.jobs} offres`;
    case 'skipped':
      return `${SKIP_LABELS[report.skip.kind]} — ${report.skip.reason}`;
    case 'error':
      return `EN ERREUR — ${report.error}`;
  }
}

/** The models used or the keyword fallback, then the incidents. */
export function describeAi(report: AiReport | null): string[] {
  if (!report) return ['IA : non utilisée, score par mots-clés et extrait de la description.'];
  const parts = Object.entries(report.byModel)
    .filter(([, count]) => count > 0)
    .map(([model, count]) => `${model} (${count} offres)`);
  if (report.keywordOnly > 0) {
    const forbidden =
      report.forbidden > 0 ? `, dont ${report.forbidden} interdites à l'IA par leur source` : '';
    parts.push(`repli sur les mots-clés (${report.keywordOnly} offres${forbidden})`);
  }
  const head = parts.length > 0 ? parts.join(', ') : 'aucune offre à évaluer';
  return [
    `IA : ${head} ; ${report.requests} requête(s).`,
    ...report.notes.map((note) => `  ${note}`),
  ];
}

function describeSources(sources: SourceReport[]): string[] {
  return sources.flatMap((source) => [
    `${source.name} : ${describeSource(source)}`,
    ...(source.apiCalls && source.status !== 'skipped'
      ? [`  appels ${source.name} : ${source.apiCalls.used} / ${source.apiCalls.max}`]
      : []),
    ...source.warnings.map((warning) => `  ⚠ ${warning}`),
  ]);
}

function describeCounts(stats: RunStats): string[] {
  return [
    `${stats.collected} offres collectées, ${stats.duplicates} doublons fusionnés, ` +
      `${stats.excluded} exclues sur l'intitulé, ${stats.ineligible} sans stack ni intitulé de développeur, ${stats.belowThreshold} sous le seuil.`,
    `Offres déjà connues écartées : ${stats.alreadySent}.`,
    `Seuils par mots-clés : à voir en premier ≥ ${thresholds.top}, à regarder ≥ ${thresholds.review}, limite ≥ ${thresholds.borderline}.`,
  ];
}

function describeAiThresholds(stats: RunStats, aiUsed: boolean): string[] {
  const { thresholds: ai, cap } = aiConfig;
  const lines: string[] = [];
  if (aiUsed || stats.aiDropped > 0) {
    lines.push(
      `Seuils de l'IA (note sur 10) : à voir en premier ≥ ${ai.top}, à regarder ≥ ${ai.review}, limite ≥ ${ai.borderline} ; ` +
        `note plafonnée à ${cap.maxRating} si suédois requis, senior ou ${cap.minYears} ans d'expérience et plus.`,
    );
  }
  if (stats.aiDropped > 0) {
    const dropped = plural(stats.aiDropped, 'offre écartée', 'offres écartées');
    lines.push(`${dropped} par l'IA (note inférieure à ${ai.borderline}).`);
  }
  return lines;
}

/** Lines starting with two spaces are rendered indented. */
export function footerLines(input: FooterInput): string[] {
  const when = RUN_TIME_FORMAT.format(input.date).replace(' ', ' à ');
  return [
    `Exécution du ${when} (heure de Paris).`,
    ...describeSources(input.sources),
    ...describeCounts(input.stats),
    ...describeAiThresholds(input.stats, input.aiUsed),
    ...describeAi(input.ai),
  ];
}
