/** French labels of the values shown in the digest mail: the mail is in French, the code in English. */
import type { EmployerType, LanguageRequirement, Seniority, WorkMode } from '../ai/schema.js';
import type { Area, Block, CapReason, Flag, SourceSkip, TopExclusion } from '../types.js';

export const BLOCK_TITLES: Record<Block, string> = {
  top: 'À voir en premier',
  review: 'À regarder',
  borderline: 'Limite',
};

export const AREA_TITLES: Record<Area, string> = { bordeaux: 'Bordeaux', stockholm: 'Stockholm' };

export const FLAG_LABELS: Record<Flag, string> = {
  'swedish-required': 'suédois requis',
  'full-remote': 'télétravail complet',
  hybrid: 'hybride',
  consultancy: 'ESN / consulting',
};

export const SENIORITY_LABELS: Record<Seniority, string | null> = {
  junior_ok: 'junior accepté',
  mid: 'intermédiaire',
  senior: 'senior',
  unspecified: null,
};

export const LANGUAGE_LABELS: Record<LanguageRequirement, string | null> = {
  english_ok: 'anglais suffisant',
  swedish_required: 'suédois requis',
  swedish_preferred: 'suédois apprécié',
  french: 'français',
  unspecified: null,
};

export const EMPLOYER_LABELS: Record<EmployerType, string | null> = {
  direct_employer: 'entreprise finale',
  consultancy: 'ESN',
  staffing_agency: 'cabinet de placement',
  unspecified: null,
};

export const WORK_MODE_LABELS: Record<WorkMode, string | null> = {
  onsite: 'sur site',
  hybrid: 'hybride',
  full_remote: 'télétravail complet',
  unspecified: null,
};

export const TOP_EXCLUSION_LABELS: Record<TopExclusion, string> = {
  senior: 'senior',
  'swedish-required': 'suédois requis',
};

export const SKIP_LABELS: Record<SourceSkip['kind'], string> = {
  'pending-access': "en attente d'accès",
  'not-configured': 'ignorée',
};

/** "1 offre", "0 offres", "2 offres". */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function formatCapReason(reason: CapReason, yearsRequired: number | null): string {
  if (reason === 'swedish-required') return 'suédois requis';
  if (reason === 'senior') return 'senior';
  return `${yearsRequired} ans exigés`;
}
