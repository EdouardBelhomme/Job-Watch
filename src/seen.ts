/**
 * History of jobs already sent, kept in data/seen.json: hash → day of first sending (YYYY-MM-DD).
 * Nothing else is written there: no title, company, link or clear-text id.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { computeFingerprint } from './dedupe.js';
import { sourcePolicies } from './policy.js';
import type { Job } from './types.js';

export type Seen = Record<string, string>;

export const SEEN_PATH = 'data/seen.json';
export const RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function toIsoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Hashes of a job: one per known id, plus one of its content (company + title + city) to
 * recognize a republished ad, unless the source forbids it (France Travail).
 */
export function computeSeenKeys(job: Job): string[] {
  const keys = [job.id, ...(job.alsoKnownAs ?? [])].map((id) => hash(`id:${id}`));
  const allowed = sourcePolicies[job.source].contentFingerprintInSeen;
  const fingerprint = allowed ? computeFingerprint(job) : null;
  if (fingerprint) keys.push(hash(`fp:${fingerprint}`));
  return keys;
}

export function isSeen(seen: Seen, job: Job): boolean {
  return computeSeenKeys(job).some((key) => key in seen);
}

/** Adds the jobs sent, without changing existing days, and drops entries older than the retention. */
export function updateSeen(seen: Seen, sent: Job[], today: Date): Seen {
  const limit = toIsoDay(new Date(today.getTime() - RETENTION_DAYS * DAY_MS));
  const next: Seen = Object.fromEntries(Object.entries(seen).filter(([, day]) => day >= limit));
  for (const job of sent) {
    for (const key of computeSeenKeys(job)) next[key] ??= toIsoDay(today);
  }
  return next;
}

/**
 * A missing file means a first run. An unreadable file stops the run instead: starting again
 * from an empty history would resend 90 days of jobs.
 */
export async function loadSeen(path = SEEN_PATH): Promise<Seen> {
  try {
    const data: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error(`${path}: unexpected format`);
    }
    return data as Seen;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

/** Writes the history with sorted keys, so that the daily committed diff stays readable. */
export async function saveSeen(seen: Seen, path = SEEN_PATH): Promise<void> {
  const sorted = Object.fromEntries(Object.entries(seen).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(path, `${JSON.stringify(sorted, null, 2)}\n`);
}
