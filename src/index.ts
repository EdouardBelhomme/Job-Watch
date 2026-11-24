import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { aiConfig } from '../config/ai.js';
import { searchConfig } from '../config/search.js';
import { applyAssessment, assessJobs } from './assess.js';
import { dedupe } from './dedupe.js';
import { geminiClient } from './gemini.js';
import { renderMail } from './mail.js';
import { sourcePolicies } from './policy.js';
import { describeAi, describeSource, type RunStats } from './report.js';
import { scoreJob } from './score.js';
import { isSeen, loadSeen, saveSeen, updateSeen } from './seen.js';
import { sendMail } from './send.js';
import { ats } from './sources/ats.js';
import { franceTravail } from './sources/franceTravail.js';
import { jobtech } from './sources/jobtech.js';
import { jobtechLinks } from './sources/jobtechLinks.js';
import type { Job, JobSource, ScoredJob, SourceReport } from './types.js';
import { cleanUrl } from './url.js';

const sources: JobSource[] = [jobtech, jobtechLinks, ats, franceTravail];

/** `--dry-run` : le mail est écrit dans ce fichier, rien n'est envoyé et seen.json n'est pas modifié. */
const DRY_RUN = process.argv.includes('--dry-run');
const DRY_RUN_FILE = 'out/mail.html';
const DRY_RUN_DATA_FILE = 'out/offres.json';
/** `--ignore-seen` : traite toutes les offres comme nouvelles, même celles déjà envoyées (calibrage avec `--dry-run`, ou renvoi volontaire). */
const IGNORE_SEEN = process.argv.includes('--ignore-seen');
/** `--lookback-days=N` : remonte N jours au lieu de `searchConfig.lookbackDays` (365 au plus : les sources ne renvoient que les annonces encore ouvertes ; France Travail garde son propre plafond de 31 jours). */
function lookbackDays(): number {
  const arg = process.argv.find((a) => a.startsWith('--lookback-days='));
  if (!arg) return searchConfig.lookbackDays;
  const days = Number(arg.split('=')[1]);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--lookback-days doit être un entier de 1 à 365');
  return days;
}
/** `--send-test` : le mail du jour est envoyé pour contrôler son rendu, seen.json n'est pas modifié. */
const SEND_TEST = process.argv.includes('--send-test');

async function collect(): Promise<{ jobs: Job[]; reports: SourceReport[] }> {
  const ctx = { lookbackDays: lookbackDays() };

  // Une source désactivée ou non configurée n'est pas appelée du tout.
  const skips = sources.map((source) => source.skip?.() ?? null);
  const active = sources.filter((_, i) => skips[i] === null);

  // Une source en panne ne doit jamais bloquer les autres.
  const results = await Promise.allSettled(active.map((source) => source.fetchJobs(ctx)));

  const jobs: Job[] = [];
  const reports: SourceReport[] = sources.map((source, i) => {
    const skip = skips[i];
    if (skip) return { name: source.name, warnings: [], status: 'skipped', skip };

    const common = { name: source.name, warnings: source.warnings?.() ?? [], apiCalls: source.apiCalls?.() };
    const result = results[active.indexOf(source)]!;
    if (result.status === 'rejected') {
      console.error(`[${source.name}] ÉCHEC :`, result.reason);
      const error = result.reason instanceof Error ? result.reason.message : String(result.reason);
      return { ...common, status: 'error', error };
    }
    // Liens sans paramètres de suivi ni suffixe de formulaire, quelle que soit la source.
    jobs.push(...result.value.map((job) => ({ ...job, url: cleanUrl(job.url) })));
    return { ...common, status: 'ok', jobs: result.value.length };
  });

  return { jobs, reports };
}

function printJobs(kept: ScoredJob[]) {
  // Dans la CI, le détail des offres de certaines sources ne doit pas finir dans les journaux.
  const inCi = Boolean(process.env.GITHUB_ACTIONS);
  for (const job of kept.slice(0, 40)) {
    if (inCi && !sourcePolicies[job.source].contentInCiLogs) {
      console.log(`${String(job.score).padStart(3)}  [${job.area}] (offre ${job.source} : détail non journalisé)`);
      continue;
    }
    console.log(`${job.ai ? `IA ${String(job.aiNote ?? job.ai.pertinence).padStart(2)}/10 ` : ''}${String(job.score).padStart(3)}  [${job.area}] ${job.title} — ${job.company ?? '?'} (${job.location})`);
    console.log(`     ${job.reasons.join(', ')}${job.flags.length ? `  | ${job.flags.join(', ')}` : ''}`);
    console.log(`     ${job.url}`);
  }
}

async function main() {
  if (DRY_RUN && SEND_TEST) throw new Error('--dry-run et --send-test ne se combinent pas');

  const { jobs: collected, reports } = await collect();

  // Le score vient avant le dédoublonnage : à lien identique, on garde l'offre la mieux notée.
  const { jobs: unique, duplicates } = dedupe(collected.map(scoreJob), (job) => job.score);
  // L'historique réel est toujours rechargé : avec --ignore-seen, les offres déjà envoyées sont renvoyées,
  // mais seen.json garde ses entrées et reçoit les nouvelles.
  const seen = await loadSeen();
  const scored = IGNORE_SEEN ? unique : unique.filter((job) => !isSeen(seen, job));
  // Retenues par les mots-clés : ce sont elles, et elles seules, qui sont soumises à l'IA.
  const eligible = scored.filter((job) => job.block !== null);
  const excluded = scored.filter((job) => job.excluded).length;
  const ineligible = scored.filter((job) => !job.excluded && !job.eligible).length;
  const stats: RunStats = {
    collected: collected.length,
    duplicates,
    alreadySent: unique.length - scored.length,
    excluded,
    ineligible,
    belowThreshold: scored.length - eligible.length - excluded - ineligible,
    aiDropped: 0,
  };

  // L'IA n'est jamais bloquante : sans clé, sur quota ou sur réponse invalide, l'offre garde son bloc par mots-clés.
  const apiKey = process.env.GEMINI_API_KEY;
  const { assessments, report: aiReport } = await assessJobs(eligible, { client: apiKey ? geminiClient(apiKey) : null });
  const assessed = eligible.map((job) => applyAssessment(job, assessments.get(job.id)));
  const kept = assessed.filter((job) => job.block !== null).sort((a, b) => (b.aiNote ?? -1) - (a.aiNote ?? -1) || b.score - a.score);
  // Notées trop bas par l'IA : pas dans le mail, mais marquées comme vues pour ne pas être renotées chaque jour.
  const aiDropped = assessed.filter((job) => job.block === null);
  stats.aiDropped = aiDropped.length;

  printJobs(kept);

  console.log("\n=== Résumé d'exécution ===");
  for (const report of reports) {
    console.log(`${report.name.padEnd(15)} ${describeSource(report)}`);
    if (report.apiCalls && report.status !== 'skipped') console.log(`Appels ${report.name} : ${report.apiCalls.used} / ${report.apiCalls.max}`);
    for (const warning of report.warnings) console.log(`⚠ ${report.name} : ${warning}`);
  }
  console.log(`${stats.collected} offres collectées, ${stats.duplicates} doublons fusionnés, ${stats.alreadySent} déjà envoyées`);
  console.log(`${kept.length} retenues (${stats.excluded} exclues sur l'intitulé, ${stats.ineligible} sans stack ni intitulé de développeur, ${stats.belowThreshold} sous le seuil)`);
  for (const area of ['bordeaux', 'stockholm'] as const) {
    const count = (list: Job[]) => list.filter((job) => job.area === area).length;
    console.log(`${area.padEnd(15)} ${count(scored)} nouvelles, ${count(kept)} retenues`);
  }
  for (const line of describeAi(aiReport)) console.log(line);
  if (stats.aiDropped > 0) console.log(`${stats.aiDropped} offre(s) écartée(s) par l'IA (note inférieure à ${aiConfig.thresholds.limite})`);
  const inBlock = (block: ScoredJob['block']) => kept.filter((job) => job.block === block).length;
  console.log(`Blocs : ${inBlock('top')} à voir en premier, ${inBlock('aRegarder')} à regarder, ${inBlock('limite')} limite`);

  // Aucune source n'a répondu : c'est un échec, même si certaines étaient simplement ignorées.
  const anySourceOk = reports.some((report) => report.status === 'ok');
  if (!anySourceOk) process.exitCode = 1;

  const now = new Date();
  const mail = renderMail({ date: now, jobs: kept, sources: reports, stats, ai: aiReport });
  console.log(`\nObjet du mail : ${mail.subject}`);

  if (DRY_RUN) {
    await mkdir('out', { recursive: true });
    await writeFile(DRY_RUN_FILE, mail.html);
    // Les mêmes offres en JSON, pour comparer la note de l'IA et le score par mots-clés.
    const rows = [...kept, ...aiDropped].map(({ id, title, company, area, block, score, reasons, ai, aiNote, aiCapReason, aiTopExclusion }) => ({ id, title, company, area, block, score, reasons, aiNote, aiCapReason, aiTopExclusion, ai }));
    await writeFile(DRY_RUN_DATA_FILE, `${JSON.stringify(rows, null, 2)}\n`);
    console.log(`Mode d'essai : mail écrit dans ${DRY_RUN_FILE} (données dans ${DRY_RUN_DATA_FILE}), rien n'est envoyé, seen.json n'est pas modifié.`);
    return;
  }

  if (SEND_TEST) {
    const result = await sendMail({ ...mail, subject: `[TEST] ${mail.subject}` });
    if (result.sent) {
      console.log("Envoi de test : mail envoyé, seen.json n'est pas modifié.");
    } else {
      console.error(`Envoi de test en échec : ${result.reason}`);
      process.exitCode = 1;
    }
    return;
  }

  // Rien de neuf et aucune source en erreur : pas de mail vide.
  if (kept.length === 0 && !reports.some((report) => report.status === 'error')) {
    console.log('Aucune nouvelle offre retenue : pas de mail envoyé.');
    return;
  }

  const result = await sendMail(mail);
  if (!result.sent) {
    // seen.json n'est mis à jour que si le mail est parti : ces offres seront reproposées.
    console.error(`Mail non envoyé : ${result.reason}. seen.json n'est pas modifié.`);
    process.exitCode = 1;
    return;
  }
  await saveSeen(updateSeen(seen, [...kept, ...aiDropped], now));
  console.log(`Mail envoyé, ${kept.length} offres ajoutées à seen.json${aiDropped.length ? `, plus ${aiDropped.length} écartées par l'IA` : ''}.`);
  // Signal lu par le workflow : l'étape qui commite seen.json ne tourne que si le mail est parti.
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'mail_sent=true\n');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
