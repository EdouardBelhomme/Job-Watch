/**
 * Keyword scoring rules: the filtering step that runs without AI.
 *
 * Patterns run on normalized text, lowercase and without accents ("développeur" becomes
 * "developpeur", "säljare" becomes "saljare", "år" becomes "ar"), so they are written without
 * accents.
 *
 * Swedish glues words together ("Frontendutvecklare", "Lösningsarkitekt", "Javautvecklare"): the
 * title patterns for utvecklare, frontend, backend, fullstack and arkitekt need no word boundary.
 */
import type { Flag } from '../src/types.js';

/**
 * What a rule does beyond its weight, applied in src/score.ts:
 * - `entry`: stack or developer-title rule. A job that fires none is never kept.
 * - `junior`: bonus cancelled when it only comes from the description of a senior title.
 * - `senior-title`: senior, lead or architect title. Caps the job to the borderline block.
 * - `other-tech-title`: title centered on a technology outside the stack. Same cap.
 */
export type RuleRole = 'entry' | 'junior' | 'senior-title' | 'other-tech-title';

export interface Rule {
  label: string;
  pattern: RegExp;
  weight: number;
  /** `title`: title only. `any`: title and description. */
  scope: 'title' | 'any';
  role?: RuleRole;
  /** Tag shown in the mail when the rule fires (stack, level). */
  tag?: string;
}

export interface FlagRule {
  flag: Flag;
  pattern: RegExp;
}

/** Explicit requirements only: "engelska" or "svenska" alone appear in almost every Swedish ad. */
const FLUENT_SWEDISH =
  /\b(flytande (i )?svenska|svenska i tal och skrift|goda kunskaper i svenska|fluent (in )?swedish|swedish is (required|a must)|obehindrat (i )?svenska)\b/;

/** "Java", "Android"… optionally followed by a glued "utvecklare" (Javautvecklare). */
const techInTitle = (names: string) => new RegExp(String.raw`\b(${names})(utvecklare)?\b`);

const OTHER_TECHNOLOGIES =
  'java|php|symfony|laravel|dotnet|cobol|sap|salesforce|android|kotlin|ruby|golang|rust|sql|embarque|embedded|data engineer|data scientist|devops|sre|qa|testeur|testare';

/** Off-topic titles: the job is dropped whatever its score. */
export const titleExclusions: RegExp[] = [
  /\b(commercial|commerciale|business developer|sales|saljare|account (manager|executive))\b/,
  /\b(marketing|community manager|seo|redacteur)\b/,
  /\b(recruteur|recruiter|rekryterare|talent acquisition|rh)\b/,
  /\b(comptable|juriste|support client|kundtjanst|helpdesk)\b/,
  /\b(alternance|alternant|apprenti|apprentissage|stage|stagiaire|internship|intern|praktik|exjobb|freelance|konsultuppdrag)\b/,
  /\b(directeur|director|head of|cto|vp|chef de projet|product owner|scrum master|projektledare)\b/,
];

export const rules: Rule[] = [
  {
    label: 'TypeScript',
    tag: 'TypeScript',
    pattern: /\btypescript\b/,
    weight: 4,
    scope: 'any',
    role: 'entry',
  },
  {
    label: 'React',
    tag: 'React',
    pattern: /\breact(\.?js)?\b/,
    weight: 4,
    scope: 'any',
    role: 'entry',
  },
  {
    label: 'Node.js',
    tag: 'Node.js',
    pattern: /\bnode(\.?js)?\b/,
    weight: 4,
    scope: 'any',
    role: 'entry',
  },
  {
    label: 'Next.js',
    tag: 'Next.js',
    pattern: /\bnext\.?js\b/,
    weight: 2,
    scope: 'any',
    role: 'entry',
  },
  {
    label: 'JavaScript',
    tag: 'JavaScript',
    pattern: /\bjavascript\b/,
    weight: 2,
    scope: 'any',
    role: 'entry',
  },
  {
    label: 'NestJS / Express',
    tag: 'NestJS / Express',
    pattern: /\b(nest\.?js|express(\.js)?)\b/,
    weight: 1,
    scope: 'any',
  },
  { label: 'Full-stack', pattern: /full[\s-]?stack/, weight: 4, scope: 'title', role: 'entry' },
  {
    label: 'Front-end / back-end',
    pattern: /(front|back)[\s-]?end/,
    weight: 3,
    scope: 'title',
    role: 'entry',
  },
  {
    /** "utvecklare" matches inside a word, except in non-technical jobs (affärsutvecklare…). */
    label: 'Developer title',
    pattern:
      /\b(developpeur|developpeuse|developers?|software engineer|ingenieur logiciel|programmerare)\b|(?<!affars|verksamhets|organisations|kompetens)utvecklare/,
    weight: 2,
    scope: 'title',
    role: 'entry',
  },
  {
    /** "Engineer" alone is not a developer title; with an explicit junior signal it is. */
    label: 'Junior engineer title',
    pattern:
      /^(?=.*(engineer|ingenjor))(?=.*\b(junior|entry[\s-]level|early[\s-]career|graduate|trainee|nyexaminerad)\b)/,
    weight: 0,
    scope: 'title',
    role: 'entry',
  },
  { label: 'Web', pattern: /\bweb\b/, weight: 1, scope: 'title' },
  {
    label: 'Junior / entry level',
    tag: 'junior',
    pattern:
      /\b(junior|debutant|jeune diplome|premier emploi|first job|entry[\s-]level|early[\s-]career|graduate|new grad|nyexaminerad|nyexad|trainee)\b/,
    weight: 4,
    scope: 'any',
    role: 'junior',
  },
  {
    label: 'Senior title',
    pattern:
      /\b(seniora?|confirme|experimente|expert|lead|principal|staff|architecte|architect)\b|arkitekt/,
    weight: -6,
    scope: 'title',
    role: 'senior-title',
  },
  {
    label: 'Senior (description)',
    pattern: /\b(senior|lead developer|tech lead)\b/,
    weight: -2,
    scope: 'any',
  },
  {
    label: '5+ years required',
    pattern: /\b([5-9]|1\d)\s*\+?\s*(ans|annees|years|ars?)\b/,
    weight: -4,
    scope: 'any',
  },
  {
    label: 'Product / user focus',
    pattern:
      /\b(product engineer|besoins? (des )?utilisateurs?|user needs|ux|product[\s-]minded|orientee? produit|anvandarbehov)\b/,
    weight: 2,
    scope: 'any',
  },
  {
    label: 'Hybrid',
    pattern: /\b(hybride|hybrid|teletravail partiel|hybridarbete)\b/,
    weight: 1,
    scope: 'any',
  },
  {
    label: 'Fully remote',
    pattern:
      /\b(full[\s-]?remote|fully remote|100\s?% (remote|teletravail|distans)|teletravail (complet|total)|remote[\s-]first|helt pa distans)\b/,
    weight: -5,
    scope: 'any',
  },
  {
    label: 'English working language',
    pattern: /\b(english[\s-]speaking|working language is english|fluent in english)\b/,
    weight: 1,
    scope: 'any',
  },
  { label: 'Fluent Swedish required', pattern: FLUENT_SWEDISH, weight: -4, scope: 'any' },
  {
    label: 'Django / Python title',
    pattern: techInTitle('django|python'),
    weight: -5,
    scope: 'title',
    role: 'other-tech-title',
  },
  {
    label: 'Swift / iOS title',
    pattern: techInTitle('swift|ios'),
    weight: -5,
    scope: 'title',
    role: 'other-tech-title',
  },
  {
    /** Whole-word "sql" also covers PL/SQL and T-SQL, but not MySQL or PostgreSQL. */
    label: 'Other technology title',
    pattern: new RegExp(`${techInTitle(OTHER_TECHNOLOGIES).source}|\\.net\\b|\\bc(#|\\+\\+)`),
    weight: -5,
    scope: 'title',
    role: 'other-tech-title',
  },
  { label: 'Django', pattern: /\bdjango\b/, weight: -1, scope: 'any' },
  { label: 'Swift', pattern: /\bswift\b/, weight: -1, scope: 'any' },
];

/** Labels shown in the mail, with no effect on the score. */
export const flagRules: FlagRule[] = [
  { flag: 'swedish-required', pattern: FLUENT_SWEDISH },
  {
    flag: 'full-remote',
    pattern:
      /\b(full[\s-]?remote|fully remote|100\s?% (remote|teletravail|distans)|teletravail (complet|total)|helt pa distans)\b/,
  },
  { flag: 'hybrid', pattern: /\b(hybride|hybrid|hybridarbete)\b/ },
  {
    flag: 'consultancy',
    pattern:
      /\b(esn|ssii|societe de (conseil|services)|chez (nos|le) clients?|konsult(bolag|uppdrag)?|consultant)\b/,
  },
];

/**
 * Lower bounds of the three mail blocks. Below `borderline`, the job is not sent. A capped job
 * (senior or other-technology title) never goes above `review - 1`.
 */
export const thresholds = {
  top: 10,
  review: 5,
  borderline: 1,
};
