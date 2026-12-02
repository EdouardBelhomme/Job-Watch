/** Matching of posting locations against the configured areas: whole words on normalized text. */
import { searchConfig } from '../../../config/search.js';
import { normalizeText } from '../../lib/text.js';
import type { Area } from '../../types.js';

export type ZonePatterns = Record<Area, RegExp>;

export interface AreaMatch {
  area: Area;
  location: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildZonePatterns(zones: Record<Area, string[]>): ZonePatterns {
  const entries = Object.entries(zones).map(([area, places]) => {
    const alternatives = places.map(escapeRegExp).join('|');
    return [area, new RegExp(`(?<![a-z])(${alternatives})(?![a-z])`)];
  });
  return Object.fromEntries(entries) as ZonePatterns;
}

const DEFAULT_PATTERNS = buildZonePatterns(searchConfig.ats.zones);

/** Area of a posting from its locations, among the areas requested; null when it is elsewhere. */
export function matchArea(
  locations: string[],
  areas: Area[],
  patterns: ZonePatterns = DEFAULT_PATTERNS,
): AreaMatch | null {
  for (const location of locations) {
    const normalized = normalizeText(location);
    const area = areas.find((candidate) => patterns[candidate].test(normalized));
    if (area) return { area, location };
  }
  return null;
}
