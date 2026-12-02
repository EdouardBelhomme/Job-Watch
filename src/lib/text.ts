/** Text helpers shared by the scoring, matching and rendering steps. */

const COMBINING_MARKS = /[̀-ͯ]/g;

/** Lowercases and strips accents: the keyword patterns are written for this form. */
export function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(COMBINING_MARKS, '');
}

/** Drops empty and blank values from a list of optional strings. */
export function filterBlank(values: ReadonlyArray<string | null | undefined>): string[] {
  return values.filter((value): value is string => Boolean(value?.trim()));
}

/**
 * Shortens text to at most `max` characters on a word boundary and adds an
 * ellipsis. A single word longer than `max` is kept whole rather than cut.
 */
export function truncateWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const lastSpace = clean.slice(0, max + 1).lastIndexOf(' ');
  const kept = lastSpace > 0 ? clean.slice(0, lastSpace) : clean.split(' ')[0]!;
  return kept.length < clean.length ? `${kept.replace(/[\s,;:(–-]+$/, '')}…` : kept;
}
