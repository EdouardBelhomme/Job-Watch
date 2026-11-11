/**
 * Nettoyage des liens d'annonce. Formes observées dans les liens de candidature de JobTech
 * le 11/11/2026 (Teamtailor, Ponty, Varbi, Recman, ReachMee…).
 */

/** Paramètres de suivi : ils ne changent pas la page affichée. */
const TRACKING_PARAM = /^(promotion|pnty_src|source|utm_[a-z_]+)$/i;

/** Suffixe du formulaire de candidature Teamtailor ; sans lui, on est sur la page de l'annonce. */
const APPLICATION_SUFFIX = /\/applications\/new\/?$/;

/** Pages qui listent toutes les offres d'un site, quand elles terminent le chemin. */
const LISTING_SEGMENTS = new Set([
  'jobs', 'job', 'jobb', 'careers', 'career', 'karriar', 'open-positions', 'positions', 'vacancies',
  'lediga-jobb', 'ledigajobb', 'lediga-tjanster', 'offres', 'recrutement',
]);

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Lien vers l'annonce plutôt que vers le formulaire : retire `/applications/new`, les paramètres de
 * suivi et l'ancre. Le reste de la requête est gardé tel quel (certains sites y mettent l'identifiant).
 */
export function cleanUrl(url: string): string {
  const parsed = parse(url);
  if (!parsed) return url;
  const path = parsed.pathname.replace(APPLICATION_SUFFIX, '');
  const query = parsed.search
    .slice(1)
    .split('&')
    .filter((part) => part !== '' && !TRACKING_PARAM.test(part.split('=')[0]!))
    .join('&');
  return `${parsed.protocol}//${parsed.host}${path}${query ? `?${query}` : ''}`;
}

/**
 * Le lien mène-t-il à la page d'une annonce ? Non si c'est un formulaire de candidature
 * (…/apply/…, …/apply:1, …/ansok, apply.recman.page, pnty-apply.…) ou la liste des offres d'un site.
 */
export function isAdPage(url: string): boolean {
  const parsed = parse(url);
  if (!parsed) return false;
  const segments = parsed.pathname.toLowerCase().split('/').filter(Boolean);

  const isForm =
    /(^|[.-])(easy)?apply\./.test(parsed.hostname) ||
    segments.some((segment) => /^(apply|ansok|ansokan|application|applications)(:.*)?$/.test(segment)) ||
    /(^|&)apply(_only)?(=|&|$)/i.test(parsed.search.slice(1));
  if (isForm) return false;

  const last = segments.at(-1);
  const isListing = parsed.search === '' && (last === undefined || LISTING_SEGMENTS.has(last));
  return !isListing;
}

/**
 * Lien à mettre dans le mail : le lien de candidature nettoyé s'il mène à une annonce,
 * sinon la page de l'annonce fournie par la source.
 */
export function pickAdUrl(applicationUrl: string | null | undefined, sourceAdUrl: string): string {
  if (applicationUrl) {
    const cleaned = cleanUrl(applicationUrl);
    if (isAdPage(cleaned)) return cleaned;
  }
  return sourceAdUrl;
}

/** Forme de comparaison : deux offres qui la partagent pointent vers la même annonce. Null si le lien n'identifie pas une annonce. */
export function canonicalUrl(url: string): string | null {
  const cleaned = cleanUrl(url);
  const parsed = parse(cleaned);
  if (!parsed || !isAdPage(cleaned)) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${host}${path}${parsed.search}`;
}
