import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fingerprint } from './dedupe.js';
import { sourcePolicies } from './policy.js';
import type { Job } from './types.js';

/**
 * Historique des offres déjà envoyées : empreinte → date du premier envoi (AAAA-MM-JJ).
 * Rien d'autre n'y est écrit : ni intitulé, ni entreprise, ni lien, ni identifiant en clair.
 */
export type Seen = Record<string, string>;

export const SEEN_PATH = 'data/seen.json';
export const RETENTION_DAYS = 90;

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Empreintes d'une offre : une par identifiant connu, plus celle du contenu (entreprise + intitulé
 * + ville) pour reconnaître une republication, sauf si la source l'interdit (France Travail).
 */
export function seenKeys(job: Job): string[] {
  const keys = [job.id, ...(job.alsoKnownAs ?? [])].map((id) => hash(`id:${id}`));
  const print = sourcePolicies[job.source].contentFingerprintInSeen ? fingerprint(job) : null;
  if (print) keys.push(hash(`fp:${print}`));
  return keys;
}

export function isSeen(seen: Seen, job: Job): boolean {
  return seenKeys(job).some((key) => key in seen);
}

/** Ajoute les offres envoyées (sans toucher aux dates existantes) et retire les entrées trop anciennes. */
export function updateSeen(seen: Seen, sent: Job[], today: Date): Seen {
  const limit = isoDay(new Date(today.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000));
  const next: Seen = {};
  for (const [key, day] of Object.entries(seen)) {
    if (day >= limit) next[key] = day;
  }
  for (const job of sent) {
    for (const key of seenKeys(job)) next[key] ??= isoDay(today);
  }
  return next;
}

export async function loadSeen(path = SEEN_PATH): Promise<Seen> {
  try {
    const data: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error(`${path} : format inattendu`);
    return data as Seen;
  } catch (err) {
    // Fichier absent = premier lancement. Un fichier illisible doit en revanche arrêter l'exécution :
    // repartir de zéro renverrait 90 jours d'offres.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

export async function saveSeen(seen: Seen, path = SEEN_PATH): Promise<void> {
  // Clés triées : le diff commité chaque jour reste lisible.
  const sorted = Object.fromEntries(Object.entries(seen).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(path, `${JSON.stringify(sorted, null, 2)}\n`);
}
