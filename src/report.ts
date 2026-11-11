import type { SourceReport, SourceSkip } from './types.js';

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
}
