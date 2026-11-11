import type { SourceName } from './types.js';

/**
 * Règles d'usage par source. C'est ici, et nulle part ailleurs, que se décident
 * les engagements pris auprès des fournisseurs de données.
 *
 * France Travail (demande d'accès à l'API « Offres d'emploi ») :
 *  - aucune offre transmise à un modèle d'IA → `llmAllowed: false`, vérifié par src/llm.ts ;
 *  - aucun contenu conservé → `contentInCiLogs: false` (les journaux GitHub Actions sont
 *    conservés par GitHub) et `contentFingerprintInSeen: false` (seen.json ne garde pour ces
 *    offres que l'empreinte de leur identifiant, pas celle dérivée de l'entreprise et de l'intitulé) ;
 *  - moins de 20 appels par jour → plafond par exécution dans config/search.ts.
 */
export interface SourcePolicy {
  /** Les offres de cette source peuvent-elles être envoyées à un modèle d'IA ? */
  llmAllowed: boolean;
  /** Le détail des offres (intitulé, entreprise, lien) peut-il apparaître dans les journaux de CI ? */
  contentInCiLogs: boolean;
  /** seen.json peut-il garder l'empreinte entreprise + intitulé + ville, en plus de celle de l'identifiant ? */
  contentFingerprintInSeen: boolean;
}

export const sourcePolicies: Record<SourceName, SourcePolicy> = {
  'france-travail': { llmAllowed: false, contentInCiLogs: false, contentFingerprintInSeen: false },
  jobtech: { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
  'jobtech-links': { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
  ats: { llmAllowed: true, contentInCiLogs: true, contentFingerprintInSeen: true },
};
