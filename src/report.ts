import type { AiReport, SourceReport, SourceSkip } from './types.js';

const SKIP_LABELS: Record<SourceSkip['kind'], string> = {
  'pending-access': "en attente d'accès",
  'not-configured': 'ignorée',
};

/** Libellé d'une source pour le résumé en console et le pied du mail. */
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

/** Nombres de l'exécution, de la collecte à l'envoi. */
export interface RunStats {
  collected: number;
  duplicates: number;
  alreadySent: number;
  excluded: number;
  ineligible: number;
  belowThreshold: number;
  /** Offres notées par l'IA sous le seuil d'envoi : non envoyées, mais inscrites dans seen.json. */
  aiDropped: number;
}

/** Lignes décrivant l'étage IA : modèle utilisé ou repli, puis les incidents. */
export function describeAi(report: AiReport | null): string[] {
  if (!report) return ['IA : non utilisée, score par mots-clés et extrait de la description.'];
  const parts = Object.entries(report.byModel)
    .filter(([, count]) => count > 0)
    .map(([model, count]) => `${model} (${count} offres)`);
  if (report.keywordOnly > 0) {
    const forbidden = report.forbidden > 0 ? `, dont ${report.forbidden} interdites à l'IA par leur source` : '';
    parts.push(`repli sur les mots-clés (${report.keywordOnly} offres${forbidden})`);
  }
  const head = parts.length > 0 ? parts.join(', ') : 'aucune offre à évaluer';
  return [`IA : ${head} ; ${report.requests} requête(s).`, ...report.notes.map((note) => `  ${note}`)];
}
