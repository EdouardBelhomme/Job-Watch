import { thresholds } from '../config/scoring.js';
import { searchConfig } from '../config/search.js';
import { sourcePolicies } from './policy.js';
import { scoreJob } from './score.js';
import { ats } from './sources/ats.js';
import { franceTravail } from './sources/franceTravail.js';
import { jobtech } from './sources/jobtech.js';
import { jobtechLinks } from './sources/jobtechLinks.js';
import type { Job, JobSource, ScoredJob, SourceSkip } from './types.js';

/** L'ordre compte : quand deux sources ont la même annonce, la première citée l'emporte. */
const sources: JobSource[] = [jobtech, jobtechLinks, ats, franceTravail];

/** État d'une source pour cette exécution. Servira aussi au pied du mail. */
type SourceReport = { source: JobSource } & (
  | { status: 'ok'; jobs: number; duplicates: number }
  | { status: 'skipped'; skip: SourceSkip }
  | { status: 'error'; error: unknown }
);

const SKIP_LABELS: Record<SourceSkip['kind'], string> = {
  'pending-access': "en attente d'accès",
  'not-configured': 'ignorée',
};

function describe(report: SourceReport): string {
  switch (report.status) {
    case 'ok':
      return `${report.jobs} offres${report.duplicates ? `, dont ${report.duplicates} déjà fournies par une autre source` : ''}`;
    case 'skipped':
      return `${SKIP_LABELS[report.skip.kind]} — ${report.skip.reason}`;
    case 'error':
      return `EN ERREUR — ${report.error instanceof Error ? report.error.message : String(report.error)}`;
  }
}

async function main() {
  const ctx = { lookbackDays: searchConfig.lookbackDays };

  // Une source désactivée ou non configurée n'est pas appelée du tout.
  const skips = sources.map((source) => source.skip?.() ?? null);
  const active = sources.filter((_, i) => skips[i] === null);

  // Une source en panne ne doit jamais bloquer les autres.
  const results = await Promise.allSettled(active.map((source) => source.fetchJobs(ctx)));

  const jobs = new Map<string, Job>();
  const reports: SourceReport[] = sources.map((source, i) => {
    const skip = skips[i];
    if (skip) return { source, status: 'skipped', skip };
    const result = results[active.indexOf(source)]!;
    if (result.status === 'rejected') {
      console.error(`[${source.name}] ÉCHEC :`, result.reason);
      return { source, status: 'error', error: result.reason };
    }
    let duplicates = 0;
    for (const job of result.value) {
      const ids = [job.id, ...(job.alsoKnownAs ?? [])];
      if (ids.some((id) => jobs.has(id))) duplicates++;
      else jobs.set(job.id, job);
    }
    return { source, status: 'ok', jobs: result.value.length, duplicates };
  });

  const scored = [...jobs.values()].map(scoreJob);
  const kept = scored.filter((job) => job.block !== null).sort((a, b) => b.score - a.score);

  // Dans la CI, le détail des offres de certaines sources ne doit pas finir dans les journaux.
  const inCi = Boolean(process.env.GITHUB_ACTIONS);
  for (const job of kept.slice(0, 40)) {
    if (inCi && !sourcePolicies[job.source].contentInCiLogs) {
      console.log(`${String(job.score).padStart(3)}  [${job.area}] (offre ${job.source} : détail non journalisé)`);
      continue;
    }
    console.log(`${String(job.score).padStart(3)}  [${job.area}] ${job.title} — ${job.company ?? '?'} (${job.location})`);
    console.log(`     ${job.reasons.join(', ')}${job.flags.length ? `  | ${job.flags.join(', ')}` : ''}`);
    console.log(`     ${job.url}`);
  }

  console.log("\n=== Résumé d'exécution ===");
  for (const report of reports) console.log(`${report.source.name.padEnd(15)} ${describe(report)}`);
  for (const { source, status } of reports) {
    if (status === 'skipped') continue;
    const calls = source.apiCalls?.();
    if (calls) console.log(`Appels ${source.name} : ${calls.used} / ${calls.max}`);
    for (const warning of source.warnings?.() ?? []) console.log(`⚠ ${source.name} : ${warning}`);
  }
  for (const area of ['bordeaux', 'stockholm'] as const) {
    const count = (list: Job[]) => list.filter((job) => job.area === area).length;
    console.log(`${area.padEnd(15)} ${count([...jobs.values()])} collectées, ${count(kept)} retenues`);
  }
  const excluded = scored.filter((job) => job.excluded).length;
  const ineligible = scored.filter((job) => !job.excluded && !job.eligible).length;
  console.log(`${jobs.size} offres collectées, ${kept.length} retenues (${excluded} exclues sur l'intitulé, ${ineligible} sans stack ni intitulé de développeur)`);
  const inBlock = (block: ScoredJob['block']) => kept.filter((job) => job.block === block).length;
  console.log(`Blocs : ${inBlock('top')} à voir en premier (≥ ${thresholds.top}), ${inBlock('aRegarder')} à regarder (≥ ${thresholds.aRegarder}), ${inBlock('limite')} limite (≥ ${thresholds.limite})`);

  // Soirée 2 : dédoublonnage inter-sources, data/seen.json, envoi du mail.

  // Échec seulement si aucune source n'a répondu (les sources ignorées ne comptent pas).
  if (!reports.some((report) => report.status === 'ok')) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
