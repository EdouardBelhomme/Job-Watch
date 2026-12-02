/**
 * Validation of the model's answer. Nothing in it is trusted: unreadable JSON, unknown or
 * duplicated ids, out-of-range or unknown values. A job without a valid assessment keeps its
 * keyword score, without a new attempt.
 */
import { aiConfig } from '../../config/ai.js';
import type { AiAssessment } from '../types.js';
import type { SentJob } from './prompt.js';
import { EMPLOYER_TYPES, LANGUAGES, SENIORITIES, WORK_MODES, type Seniority } from './schema.js';

export interface ParsedAssessments {
  /** Valid assessments, by short id of the batch. */
  valid: Map<string, AiAssessment>;
  /** What was rejected and why, shown in the run summary. */
  rejected: string[];
}

type Entry = Record<string, unknown>;

/** A web or email address, or markup, has nothing to do in a summary, a title or a stack item. */
const SUSPICIOUS = /https?:|www\.|[\w.-]+@[\w-]+\.\w|<[a-z/!]/i;

/** Sentences of a summary claiming a junior role, removed when that level is not proven. */
const JUNIOR_CLAIM =
  /\b(juniors?|d[ée]butants?|d[ée]butantes?|jeunes? dipl[ôo]m[ée]e?s?|sans exp[ée]rience|premier emploi|premi[èe]re exp[ée]rience|entry[\s-]level|graduates?|new grads?|beginners?|no (prior )?experience|first job|early[\s-]career)\b/i;

/** Quotes and ellipses the model may add around a quote. */
const QUOTE_DECORATION = /^["'«»“”„…. ]+|["'«»“”„… ]+$/g;

const MAX_RELEVANCE = 10;
const MAX_YEARS = 40;
const MAX_STACK_RECEIVED = 12;
const MAX_STACK_KEPT = 6;
const MAX_STACK_ITEM_LENGTH = 40;
const SUMMARY_LENGTH = { min: 20, max: 700 };
const TITLE_LENGTH = { min: 2, max: 160 };

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Comparison form of a quote and of the ad: case, spaces, quotes and dashes unified. */
function toComparable(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Keeps a quote when it fits in `maxEvidenceWords` words and appears as is in the text sent to
 * the model. Returns the cleaned quote, or null when it is missing, too long or not found.
 */
export function verifyEvidence(quote: unknown, sentText: string): string | null {
  if (typeof quote !== 'string') return null;
  const cleaned = collapseSpaces(quote).replace(QUOTE_DECORATION, '');
  if (cleaned.length < 3 || cleaned.split(' ').length > aiConfig.maxEvidenceWords) return null;
  if (SUSPICIOUS.test(cleaned)) return null;
  return toComparable(sentText).includes(toComparable(cleaned)) ? cleaned : null;
}

function removeJuniorClaims(summary: string): string | null {
  const sentences = summary.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [summary];
  const kept = sentences
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !JUNIOR_CLAIM.test(sentence));
  return kept.length > 0 ? kept.join(' ') : null;
}

function checkEnums(entry: Entry): string | null {
  const relevance = entry.relevance;
  const validRelevance =
    Number.isInteger(relevance) &&
    (relevance as number) >= 0 &&
    (relevance as number) <= MAX_RELEVANCE;
  if (!validRelevance) return `relevance outside 0 to ${MAX_RELEVANCE}`;
  if (!isOneOf(SENIORITIES, entry.seniority)) return 'unknown seniority';
  if (!isOneOf(LANGUAGES, entry.language)) return 'unknown language';
  if (!isOneOf(EMPLOYER_TYPES, entry.employer_type)) return 'unknown employer type';
  if (!isOneOf(WORK_MODES, entry.work_mode)) return 'unknown work mode';
  return null;
}

function isValidYears(years: unknown): years is number | null {
  if (years === null) return true;
  return Number.isInteger(years) && (years as number) >= 0 && (years as number) <= MAX_YEARS;
}

/** Stack names, deduplicated case-insensitively; null when the list is invalid. */
function readStack(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_STACK_RECEIVED) return null;
  const stack: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length > MAX_STACK_ITEM_LENGTH) return null;
    if (SUSPICIOUS.test(item)) return null;
    const name = collapseSpaces(item);
    const known = stack.some((other) => other.toLowerCase() === name.toLowerCase());
    if (name && !known) stack.push(name);
  }
  return stack.slice(0, MAX_STACK_KEPT);
}

function checkSummary(value: unknown): string | null {
  if (typeof value !== 'string') return 'missing summary';
  const summary = collapseSpaces(value);
  if (summary.length < SUMMARY_LENGTH.min || summary.length > SUMMARY_LENGTH.max) {
    return 'summary length out of range';
  }
  return SUSPICIOUS.test(summary) ? 'summary contains a link, an address or markup' : null;
}

/** Kept only for an English sheet, when plausible and different; it never rejects the entry. */
function readTranslatedTitle(value: unknown, sent: SentJob): string | undefined {
  const title = typeof value === 'string' ? collapseSpaces(value) : '';
  const plausible = title.length >= TITLE_LENGTH.min && title.length <= TITLE_LENGTH.max;
  const different = title.toLowerCase() !== sent.title.trim().toLowerCase();
  return sent.translateTitle && plausible && !SUSPICIOUS.test(title) && different
    ? title
    : undefined;
}

/** Builds the assessment; the seniority is only kept when its quote is found in the ad. */
function buildAssessment(
  entry: Entry,
  model: string,
  sent: SentJob,
  stack: string[],
): AiAssessment {
  const seniority = entry.seniority as Seniority;
  const evidence =
    seniority === 'unspecified' ? null : verifyEvidence(entry.seniority_evidence, sent.text);
  const unproven = seniority !== 'unspecified' && evidence === null;
  const summary = collapseSpaces(entry.summary as string);
  const translatedTitle = readTranslatedTitle(entry.localized_title, sent);
  return {
    model,
    relevance: entry.relevance as number,
    seniority: unproven ? 'unspecified' : seniority,
    seniorityEvidence: evidence,
    ...(unproven ? { unprovenSeniority: seniority as Exclude<Seniority, 'unspecified'> } : {}),
    yearsRequired: (entry.years_required ?? null) as number | null,
    language: entry.language as AiAssessment['language'],
    employerType: entry.employer_type as AiAssessment['employerType'],
    stack,
    workMode: entry.work_mode as AiAssessment['workMode'],
    summary: unproven ? removeJuniorClaims(summary) : summary,
    ...(translatedTitle ? { translatedTitle } : {}),
  };
}

/** Returns the reason of the rejection, or the validated assessment. */
function validateEntry(entry: unknown, model: string, sent: SentJob): AiAssessment | string {
  if (typeof entry !== 'object' || entry === null) return 'entry is not an object';
  const fields = entry as Entry;
  const enumError = checkEnums(fields);
  if (enumError) return enumError;
  if (!isValidYears(fields.years_required ?? null)) return 'invalid years of experience';
  const stack = readStack(fields.stack);
  if (!stack) return 'invalid stack';
  const summaryError = checkSummary(fields.summary);
  if (summaryError) return summaryError;
  return buildAssessment(fields, model, sent, stack);
}

/** Some models wrap the JSON in text or code fences: keep from the first brace to the last. */
function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
}

function readEntries(text: string): unknown[] | string {
  let data: unknown;
  try {
    data = extractJson(text);
  } catch {
    return 'response is not JSON';
  }
  const entries = (data as { jobs?: unknown } | null)?.jobs;
  return Array.isArray(entries) ? entries : 'response has no "jobs" list';
}

/** Two assessments of the same job cancel each other: there is no telling which one to trust. */
function collectEntries(entries: unknown[], sent: ReadonlyMap<string, SentJob>, model: string) {
  const result: ParsedAssessments = { valid: new Map(), rejected: [] };
  const duplicated = new Set<string>();
  for (const entry of entries) {
    const id = (entry as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !sent.has(id)) {
      result.rejected.push('unknown id');
    } else if (result.valid.has(id) || duplicated.has(id)) {
      result.valid.delete(id);
      duplicated.add(id);
      result.rejected.push(`${id}: duplicate id`);
    } else {
      const assessment = validateEntry(entry, model, sent.get(id)!);
      if (typeof assessment === 'string') result.rejected.push(`${id}: ${assessment}`);
      else result.valid.set(id, assessment);
    }
  }
  return result;
}

/** Reads the answer of one batch; `sent` maps each short id to the job as sent to the model. */
export function parseAssessments(
  text: string,
  sent: ReadonlyMap<string, SentJob>,
  model: string,
): ParsedAssessments {
  const entries = readEntries(text);
  if (typeof entries === 'string') return { valid: new Map(), rejected: [entries] };
  const result = collectEntries(entries, sent, model);
  for (const id of sent.keys()) {
    const explained = result.rejected.some((reason) => reason.startsWith(`${id}:`));
    if (!result.valid.has(id) && !explained) {
      result.rejected.push(`${id}: missing from the response`);
    }
  }
  return result;
}
