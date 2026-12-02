/** Collection settings: what each source is asked for. Fine filtering is in config/scoring.ts. */
import type { Area } from '../src/types.js';

export interface FranceTravailConfig {
  /** Off until France Travail grants the `api_offresdemploiv2` scope; no call is made when off. */
  enabled: boolean;
  /** Commitment: fewer than 20 calls a day. 9 per run leaves room for one manual run a day. */
  maxCallsPerRun: number;
  department: string;
  /** One search per entry, merged afterwards; keys are raw API parameters. */
  queries: Array<Record<string, string>>;
  /** `CDI` to only ask for permanent contracts, null for every contract. */
  contractType: string | null;
}

export interface JobtechConfig {
  regions: string[];
  occupationFields: string[];
}

export interface JobtechLinksConfig extends JobtechConfig {
  /** Source excluded server-side (label of `source_links`), or null to ask for everything. */
  excludeSource: string | null;
}

export interface AtsConfig {
  /** Places kept, matched as whole words against the normalized location of each posting. */
  zones: Record<Area, string[]>;
  /** Companies fetched in parallel; calls to one company stay sequential. */
  concurrency: number;
  /** SmartRecruiters: pages of 100 postings per company and country. */
  smartRecruitersMaxPages: number;
}

export interface SearchConfig {
  /** Three days cover a weekend or a missed run. */
  lookbackDays: number;
  franceTravail: FranceTravailConfig;
  jobtech: JobtechConfig;
  jobtechLinks: JobtechLinksConfig;
  ats: AtsConfig;
}

export const searchConfig: SearchConfig = {
  lookbackDays: 3,
  franceTravail: {
    enabled: false,
    maxCallsPerRun: 9,
    department: '33',
    /** ROME codes M1805 (software development) and M1855 (web developer), plus a keyword search. */
    queries: [{ codeROME: 'M1805' }, { codeROME: 'M1855' }, { motsCles: 'développeur' }],
    contractType: 'CDI',
  },
  jobtech: {
    /** 01: Stockholms län (Stockholm, Solna, Sundbyberg, Kista…). */
    regions: ['01'],
    /** apaJ_2ja_LuF: the Data/IT occupation field of the JobTech taxonomy. */
    occupationFields: ['apaJ_2ja_LuF'],
  },
  jobtechLinks: {
    /** CifL_Rzy_Mku: Stockholms län, as a taxonomy id (this API does not take region codes). */
    regions: ['CifL_Rzy_Mku'],
    /** Data/IT; here the field is assigned automatically by JobTech, not by the employer. */
    occupationFields: ['apaJ_2ja_LuF'],
    /** Platsbanken ads already come from JobSearch, with their full description. */
    excludeSource: 'arbetsformedlingen.se',
  },
  ats: {
    zones: {
      /** No "Bruges": the Belgian city would give false positives. */
      bordeaux: [
        'bordeaux',
        'gironde',
        'merignac',
        'pessac',
        'talence',
        'begles',
        'cenon',
        'lormont',
        'floirac',
        'le bouscat',
        'blanquefort',
        'gradignan',
        "villenave-d'ornon",
        'le haillan',
        'eysines',
        'saint-medard-en-jalles',
        'martillac',
        'canejan',
        'cestas',
        'libourne',
      ],
      stockholm: [
        'stockholm',
        'solna',
        'sundbyberg',
        'kista',
        'nacka',
        'lidingo',
        'danderyd',
        'taby',
        'sollentuna',
        'jarfalla',
        'huddinge',
        'botkyrka',
        'sodertalje',
        'upplands vasby',
        'bromma',
      ],
    },
    concurrency: 4,
    smartRecruitersMaxPages: 15,
  },
};
