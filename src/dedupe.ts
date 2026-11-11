import { searchConfig } from '../config/search.js';
import { normalizeText } from './score.js';
import type { Job, SourceName } from './types.js';
import { canonicalUrl } from './url.js';

/**
 * Dédoublonnage inter-sources.
 *
 * Deux offres sont la même si elles partagent un identifiant (`source:id`, `alsoKnownAs`), une
 * empreinte « entreprise normalisée | intitulé normalisé | ville » ou le même lien d'annonce
 * (URL canonique, sans paramètres de suivi ni suffixe de formulaire). On garde la version de la
 * source la mieux placée ci-dessous ; à source égale, celle dont la description est la plus longue.
 */
const SOURCE_PRIORITY: SourceName[] = ['ats', 'jobtech', 'jobtech-links', 'france-travail'];

/** Formes juridiques et mentions de pays qui varient d'une plateforme à l'autre. */
const COMPANY_NOISE = new Set([
  'ab', 'aktiebolag', 'aktiebolaget', 'abp', 'publ', 'as', 'oy', 'sas', 'sasu', 'sa', 'sarl', 'eurl',
  'inc', 'ltd', 'llc', 'gmbh', 'sweden', 'sverige', 'france', 'filial',
]);

const words = (text: string) => normalizeText(text).replace(/[^a-z0-9]+/g, ' ').trim();

export function normalizeCompany(company: string): string {
  // « Nordea Bank Abp, filial i Sverige » → « nordea bank ».
  const all = words(company).replace(/\bfilial i \w+/g, ' ').split(' ').filter(Boolean);
  const kept = all.filter((word) => !COMPANY_NOISE.has(word));
  return (kept.length > 0 ? kept : all).join(' ');
}

export function normalizeTitle(title: string): string {
  // Mentions de genre : (H/F), F/H, (m/w/d), F/M/NB…
  return words(normalizeText(title).replace(/\(?\b[hfmwdx](\/(nb|[hfmwdx]))+\b\)?/g, ' '));
}

/** Ville de référence : la première commune connue de la zone trouvée dans le libellé, sinon le libellé. */
export function normalizeCity(job: Pick<Job, 'location' | 'area'>): string {
  const location = normalizeText(job.location);
  const place = searchConfig.ats.zones[job.area].find((name) => new RegExp(`(?<![a-z])${name}(?![a-z])`).test(location));
  return place ?? words(location);
}

/** Empreinte inter-sources, ou null sans nom d'entreprise (trop de faux doublons sinon). */
export function fingerprint(job: Pick<Job, 'company' | 'title' | 'location' | 'area'>): string | null {
  if (!job.company?.trim()) return null;
  return `${normalizeCompany(job.company)}|${normalizeTitle(job.title)}|${normalizeCity(job)}`;
}

const rank = (job: Job) => {
  const index = SOURCE_PRIORITY.indexOf(job.source);
  return index === -1 ? SOURCE_PRIORITY.length : index;
};

export function dedupe(jobs: Job[]): { jobs: Job[]; duplicates: number } {
  // Meilleure source d'abord ; à source égale, la description la plus longue.
  const ordered = [...jobs].sort((a, b) => rank(a) - rank(b) || b.description.length - a.description.length);

  const byKey = new Map<string, Job>();
  const kept: Job[] = [];
  for (const job of ordered) {
    const print = fingerprint(job);
    const ids = [job.id, ...(job.alsoKnownAs ?? [])];
    const link = canonicalUrl(job.url);
    const keys = [...ids, ...(print ? [`fp:${print}`] : []), ...(link ? [`url:${link}`] : [])];

    const winner = keys.map((key) => byKey.get(key)).find((found) => found !== undefined);
    if (winner) {
      // Le gagnant retient les identifiants du doublon : seen.json les marquera tous comme envoyés.
      winner.alsoKnownAs = [...new Set([...(winner.alsoKnownAs ?? []), ...ids])].filter((id) => id !== winner.id);
      for (const key of keys) if (!byKey.has(key)) byKey.set(key, winner);
      continue;
    }
    const copy = { ...job };
    kept.push(copy);
    for (const key of keys) byKey.set(key, copy);
  }
  return { jobs: kept, duplicates: jobs.length - kept.length };
}
