/** Contract with the model: allowed values and the JSON schema sent as `response_format`. */

export const SENIORITIES = ['junior_ok', 'mid', 'senior', 'unspecified'] as const;
export const LANGUAGES = [
  'english_ok',
  'swedish_required',
  'swedish_preferred',
  'french',
  'unspecified',
] as const;
export const EMPLOYER_TYPES = [
  'direct_employer',
  'consultancy',
  'staffing_agency',
  'unspecified',
] as const;
export const WORK_MODES = ['onsite', 'hybrid', 'full_remote', 'unspecified'] as const;

export type Seniority = (typeof SENIORITIES)[number];
export type LanguageRequirement = (typeof LANGUAGES)[number];
export type EmployerType = (typeof EMPLOYER_TYPES)[number];
export type WorkMode = (typeof WORK_MODES)[number];

/** Bounds are checked again in src/ai/parse.ts: the API does not enforce them all. */
export const responseSchema = {
  type: 'object',
  properties: {
    jobs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Job id, copied as is.' },
          relevance: { type: 'integer', minimum: 0, maximum: 10 },
          seniority: { type: 'string', enum: SENIORITIES },
          seniority_evidence: {
            type: ['string', 'null'],
            description:
              'Exact quote from the ad, 15 words at most, supporting the seniority. null when the seniority is unspecified.',
          },
          years_required: {
            type: ['integer', 'null'],
            description: 'Years of experience required, null when not stated.',
          },
          language: { type: 'string', enum: LANGUAGES },
          employer_type: { type: 'string', enum: EMPLOYER_TYPES },
          stack: {
            type: 'array',
            items: { type: 'string' },
            description: 'Central technologies of the role, 6 at most.',
          },
          work_mode: { type: 'string', enum: WORK_MODES },
          localized_title: {
            type: 'string',
            description:
              'Title in the sheet language (translated into English for an English sheet).',
          },
          summary: { type: 'string', description: 'Two sentences in the sheet language.' },
        },
        required: [
          'id',
          'relevance',
          'seniority',
          'seniority_evidence',
          'years_required',
          'language',
          'employer_type',
          'stack',
          'work_mode',
          'localized_title',
          'summary',
        ],
      },
    },
  },
  required: ['jobs'],
} as const;
