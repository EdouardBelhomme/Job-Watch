/**
 * Ad link cleaning, based on the application links seen in JobTech ads
 * (Teamtailor, Ponty, Varbi, Recman, ReachMee…).
 */

/** Tracking parameters: they do not change the page shown. */
const TRACKING_PARAM = /^(promotion|pnty_src|source|utm_[a-z_]+)$/i;

/** Suffix of the Teamtailor application form; without it, the link shows the ad. */
const APPLICATION_SUFFIX = /\/applications\/new\/?$/;

/** Last path segments of pages that list all the jobs of a site. */
const LISTING_SEGMENTS = new Set([
  'jobs',
  'job',
  'jobb',
  'careers',
  'career',
  'karriar',
  'open-positions',
  'positions',
  'vacancies',
  'lediga-jobb',
  'ledigajobb',
  'lediga-tjanster',
  'offres',
  'recrutement',
]);

const FORM_HOST = /(^|[.-])(easy)?apply\./;
const FORM_SEGMENT = /^(apply|ansok|ansokan|application|applications)(:.*)?$/;
const FORM_QUERY = /(^|&)apply(_only)?(=|&|$)/i;

function parseHttpUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Points to the ad rather than to the form: drops `/applications/new`, the
 * tracking parameters and the fragment. Other query parameters are kept as
 * they are, since some sites put the ad id there.
 */
export function cleanUrl(url: string): string {
  const parsed = parseHttpUrl(url);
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
 * Whether the link shows an ad: not an application form (…/apply/…,
 * …/apply:1, …/ansok, apply.recman.page, pnty-apply.…) nor the job list of a
 * site.
 */
export function isAdPage(url: string): boolean {
  const parsed = parseHttpUrl(url);
  if (!parsed) return false;
  const segments = parsed.pathname.toLowerCase().split('/').filter(Boolean);
  const isForm =
    FORM_HOST.test(parsed.hostname) ||
    segments.some((segment) => FORM_SEGMENT.test(segment)) ||
    FORM_QUERY.test(parsed.search.slice(1));
  if (isForm) return false;
  const last = segments.at(-1);
  return !(parsed.search === '' && (last === undefined || LISTING_SEGMENTS.has(last)));
}

/** Link put in the mail: the cleaned application link when it shows the ad, else the source's ad page. */
export function pickAdUrl(applicationUrl: string | null | undefined, sourceAdUrl: string): string {
  if (applicationUrl) {
    const cleaned = cleanUrl(applicationUrl);
    if (isAdPage(cleaned)) return cleaned;
  }
  return sourceAdUrl;
}

/** Comparison form of an ad link, or null when the link does not identify an ad. */
export function toCanonicalUrl(url: string): string | null {
  const cleaned = cleanUrl(url);
  const parsed = parseHttpUrl(cleaned);
  if (!parsed || !isAdPage(cleaned)) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${host}${path}${parsed.search}`;
}
