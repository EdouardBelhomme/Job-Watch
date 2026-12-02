/**
 * Cross-source deduplication. Two jobs are the same when they share an id (`source:id` or an
 * alias), a "company | title | city" fingerprint or the same canonical ad link.
 *
 * Which one is kept:
 * - same ad link: the best-scored one, so that a page also published under a "Senior" title
 *   does not lose its better-ranked version;
 * - otherwise: the best source below, then the longest description. The score does not count
 *   here, since a truncated excerpt can score higher than the full ad.
 */
import { searchConfig } from '../config/search.js';
import { normalizeText } from './lib/text.js';
import { toCanonicalUrl } from './lib/url.js';
import type { Job, SourceName } from './types.js';

const SOURCE_PRIORITY: SourceName[] = ['ats', 'jobtech', 'jobtech-links', 'france-travail'];

/** Legal forms and country names that vary from one platform to another. */
const COMPANY_NOISE = new Set([
  'ab',
  'aktiebolag',
  'aktiebolaget',
  'abp',
  'publ',
  'as',
  'oy',
  'sas',
  'sasu',
  'sa',
  'sarl',
  'eurl',
  'inc',
  'ltd',
  'llc',
  'gmbh',
  'sweden',
  'sverige',
  'france',
  'filial',
]);

/** Gender mentions in titles: (H/F), F/H, (m/w/d), F/M/NB… */
const GENDER_MENTION = /\(?\b[hfmwdx](\/(nb|[hfmwdx]))+\b\)?/g;

export interface DedupeResult<T extends Job> {
  jobs: T[];
  duplicates: number;
}

function toWords(text: string): string {
  return normalizeText(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "Nordea Bank Abp, filial i Sverige" becomes "nordea bank". */
export function normalizeCompany(company: string): string {
  const all = toWords(company)
    .replace(/\bfilial i \w+/g, ' ')
    .split(' ')
    .filter(Boolean);
  const kept = all.filter((word) => !COMPANY_NOISE.has(word));
  return (kept.length > 0 ? kept : all).join(' ');
}

export function normalizeTitle(title: string): string {
  return toWords(normalizeText(title).replace(GENDER_MENTION, ' '));
}

/** Reference city: the first known place of the area found in the location, else the location. */
export function normalizeCity(job: Pick<Job, 'location' | 'area'>): string {
  const location = normalizeText(job.location);
  const place = searchConfig.ats.zones[job.area].find((name) =>
    new RegExp(`(?<![a-z])${name}(?![a-z])`).test(location),
  );
  return place ?? toWords(location);
}

/** Cross-source fingerprint, or null without a company name (too many false duplicates). */
export function computeFingerprint(
  job: Pick<Job, 'company' | 'title' | 'location' | 'area'>,
): string | null {
  if (!job.company?.trim()) return null;
  return `${normalizeCompany(job.company)}|${normalizeTitle(job.title)}|${normalizeCity(job)}`;
}

function sourceRank(job: Job): number {
  const index = SOURCE_PRIORITY.indexOf(job.source);
  return index === -1 ? SOURCE_PRIORITY.length : index;
}

function idsOf(job: Job): string[] {
  return [job.id, ...(job.alsoKnownAs ?? [])];
}

function keysOf(job: Job): string[] {
  const fingerprint = computeFingerprint(job);
  const link = toCanonicalUrl(job.url);
  return [
    ...idsOf(job),
    ...(fingerprint ? [`fp:${fingerprint}`] : []),
    ...(link ? [`url:${link}`] : []),
  ];
}

/** Titles other than the winner's, each normalized title once. */
function distinctOtherTitles(titles: string[], winnerTitle: string): string[] {
  const normalized = titles.map(normalizeTitle);
  const winner = normalizeTitle(winnerTitle);
  return titles.filter(
    (_, index) => normalized[index] !== winner && normalized.indexOf(normalized[index]!) === index,
  );
}

/** Replaces the content of `target` in place, so that every key already indexed still points to it. */
function replaceContent<T extends Job>(target: T, source: T): void {
  for (const key of Object.keys(target)) delete (target as Record<string, unknown>)[key];
  Object.assign(target, source);
}

class DedupeIndex<T extends Job> {
  readonly kept: T[] = [];
  private readonly byKey = new Map<string, T>();

  constructor(private readonly scoreOf?: (job: T) => number) {}

  add(job: T): void {
    const keys = keysOf(job);
    const winner = keys.map((key) => this.byKey.get(key)).find((found) => found !== undefined);
    if (winner) this.merge(winner, job, keys);
    else this.insert({ ...job }, keys);
  }

  private insert(job: T, keys: string[]): void {
    this.kept.push(job);
    for (const key of keys) this.byKey.set(key, job);
  }

  private merge(winner: T, job: T, keys: string[]): void {
    const allIds = [...idsOf(winner), ...idsOf(job)];
    const allTitles = [winner.title, ...(winner.otherTitles ?? [])];
    allTitles.push(job.title, ...(job.otherTitles ?? []));
    if (this.prefersOnSameLink(winner, job)) replaceContent(winner, job);
    winner.alsoKnownAs = [...new Set(allIds)].filter((id) => id !== winner.id);
    const otherTitles = distinctOtherTitles(allTitles, winner.title);
    if (otherTitles.length > 0) winner.otherTitles = otherTitles;
    else delete winner.otherTitles;
    for (const key of keys) if (!this.byKey.has(key)) this.byKey.set(key, winner);
  }

  private prefersOnSameLink(winner: T, job: T): boolean {
    const link = toCanonicalUrl(job.url);
    const sameLink = link !== null && this.byKey.get(`url:${link}`) === winner;
    return sameLink && this.scoreOf !== undefined && this.scoreOf(job) > this.scoreOf(winner);
  }
}

/**
 * Merges duplicates. The winner keeps the ids of its duplicates (seen.json marks them all as
 * sent) and their other titles (shown in the mail). `scoreOf` breaks ties on the same ad link.
 */
export function dedupeJobs<T extends Job>(
  jobs: T[],
  scoreOf?: (job: T) => number,
): DedupeResult<T> {
  const ordered = [...jobs].sort(
    (a, b) => sourceRank(a) - sourceRank(b) || b.description.length - a.description.length,
  );
  const index = new DedupeIndex(scoreOf);
  for (const job of ordered) index.add(job);
  return { jobs: index.kept, duplicates: jobs.length - index.kept.length };
}
