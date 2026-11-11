import { searchConfig } from '../config/search.js';
import { normalizeText } from './score.js';
import type { Job, SourceName } from './types.js';
import { canonicalUrl } from './url.js';

/**
 * Dédoublonnage inter-sources.
 *
 * Deux offres sont la même si elles partagent un identifiant (`source:id`, `alsoKnownAs`), une
 * empreinte « entreprise normalisée | intitulé normalisé | ville » ou le même lien d'annonce
 * (URL canonique, sans paramètres de suivi ni suffixe de formulaire).
 *
 * Laquelle garder :
 *  - même lien d'annonce : la mieux notée (une même page publiée sous deux intitulés, dont un
 *    « Senior », ne doit pas faire perdre la version la mieux classée) ;
 *  - sinon : la source la mieux placée ci-dessous, puis la description la plus longue. Le score ne
 *    compte pas ici, car un extrait tronqué peut être mieux noté que l'annonce complète.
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

const sameTitle = (a: string, b: string) => normalizeTitle(a) === normalizeTitle(b);

/** `scoreOf` : score par mots-clés de l'offre, pour départager deux offres qui ont le même lien. */
export function dedupe<T extends Job>(jobs: T[], scoreOf?: (job: T) => number): { jobs: T[]; duplicates: number } {
  // Meilleure source d'abord ; à source égale, la description la plus longue.
  const ordered = [...jobs].sort((a, b) => rank(a) - rank(b) || b.description.length - a.description.length);

  const byKey = new Map<string, T>();
  const kept: T[] = [];
  for (const job of ordered) {
    const print = fingerprint(job);
    const link = canonicalUrl(job.url);
    const ids = [job.id, ...(job.alsoKnownAs ?? [])];
    const keys = [...ids, ...(print ? [`fp:${print}`] : []), ...(link ? [`url:${link}`] : [])];

    const winner = keys.map((key) => byKey.get(key)).find((found) => found !== undefined);
    if (!winner) {
      const copy = { ...job };
      kept.push(copy);
      for (const key of keys) byKey.set(key, copy);
      continue;
    }

    // Le gagnant retient les identifiants du doublon (seen.json les marquera tous comme envoyés)
    // et ses autres intitulés (affichés dans le mail).
    const allIds = [winner.id, ...(winner.alsoKnownAs ?? []), ...ids];
    const allTitles = [winner.title, ...(winner.otherTitles ?? []), job.title, ...(job.otherTitles ?? [])];

    const sameLink = link !== null && byKey.get(`url:${link}`) === winner;
    if (sameLink && scoreOf && scoreOf(job) > scoreOf(winner)) {
      // Même annonce, mieux notée sous cet intitulé : son contenu remplace celui du gagnant.
      // L'objet reste le même, toutes les clés déjà enregistrées continuent de pointer dessus.
      for (const key of Object.keys(winner)) delete (winner as Record<string, unknown>)[key];
      Object.assign(winner, job);
    }
    winner.alsoKnownAs = [...new Set(allIds)].filter((id) => id !== winner.id);
    const otherTitles = allTitles.filter((title, i) => !sameTitle(title, winner.title) && allTitles.findIndex((t) => sameTitle(t, title)) === i);
    if (otherTitles.length > 0) winner.otherTitles = otherTitles;
    else delete winner.otherTitles;
    for (const key of keys) if (!byKey.has(key)) byKey.set(key, winner);
  }
  return { jobs: kept, duplicates: jobs.length - kept.length };
}
