/**
 * France Travail "Offres d'emploi v2" API. It is no longer self-service: access has been
 * requested, and the source stays disabled in config/search.ts until it is granted. The
 * commitments made in the request are listed in src/policy.ts.
 */
import { searchConfig, type FranceTravailConfig } from '../../config/search.js';
import { CallBudget } from '../lib/http.js';
import { sourcePolicies } from '../policy.js';
import type { ApiCalls, FetchContext, Job, JobSource, SourceSkip } from '../types.js';
import { UNTITLED } from './shared.js';

/** Absolute cap per run, whatever config/search.ts says (commitment: fewer than 20 calls a day). */
const HARD_MAX_CALLS = 9;
const TOKEN_URL =
  'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire';
const SEARCH_URL = 'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search';
const SCOPE = 'api_offresdemploiv2 o2dsoffre';
const PAGE_SIZE = 150;
/** The API refuses a higher first index. */
const MAX_FIRST_INDEX = 1000;
/** Values accepted by `publieeDepuis`, in days. */
const PUBLISHED_SINCE_DAYS = [1, 3, 7, 14, 31];
const DEFAULT_LOCATION = 'Gironde';
const DETAIL_URL = 'https://candidat.francetravail.fr/offres/recherche/detail/';

export interface FtOffer {
  id: string;
  intitule?: string;
  description?: string;
  dateCreation?: string;
  typeContrat?: string;
  typeContratLibelle?: string;
  lieuTravail?: { libelle?: string };
  entreprise?: { nom?: string };
  salaire?: { libelle?: string };
  origineOffre?: { urlOrigine?: string; partenaires?: Array<{ url?: string }> };
}

/** A partner site's offer links to the original page rather than to France Travail's. */
export function toJob(offer: FtOffer): Job {
  const partnerUrl = offer.origineOffre?.partenaires?.find((partner) => partner.url)?.url;
  return {
    id: `france-travail:${offer.id}`,
    source: 'france-travail',
    sourceId: offer.id,
    area: 'bordeaux',
    title: offer.intitule?.trim() || UNTITLED,
    company: offer.entreprise?.nom ?? null,
    location: offer.lieuTravail?.libelle ?? DEFAULT_LOCATION,
    description: offer.description ?? '',
    url: partnerUrl ?? offer.origineOffre?.urlOrigine ?? `${DETAIL_URL}${offer.id}`,
    publishedAt: offer.dateCreation ?? null,
    contractType: offer.typeContratLibelle ?? offer.typeContrat ?? null,
    salary: offer.salaire?.libelle ?? null,
    llmAllowed: sourcePolicies['france-travail'].llmAllowed,
  };
}

async function fetchToken(budget: CallBudget): Promise<string> {
  const clientId = process.env.FRANCE_TRAVAIL_CLIENT_ID;
  const clientSecret = process.env.FRANCE_TRAVAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('FRANCE_TRAVAIL_CLIENT_ID / FRANCE_TRAVAIL_CLIENT_SECRET missing');
  }
  const response = await budget.request(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: SCOPE,
    }),
  });
  const data = (await response.json()) as { access_token: string };
  return data.access_token;
}

/** One paged search. The Content-Range header ("offres 0-149/523") gives the total. */
async function search(
  budget: CallBudget,
  token: string,
  criteria: Record<string, string>,
): Promise<FtOffer[]> {
  const offers: FtOffer[] = [];
  for (let first = 0; first <= MAX_FIRST_INDEX; first += PAGE_SIZE) {
    if (budget.remaining === 0) {
      console.warn(`[france-travail] budget of ${budget.max} calls reached, paging stopped`);
      break;
    }
    const params = new URLSearchParams({ ...criteria, range: `${first}-${first + PAGE_SIZE - 1}` });
    const headers = { authorization: `Bearer ${token}` };
    const response = await budget.request(`${SEARCH_URL}?${params}`, { headers });
    if (response.status === 204) break;
    const data = (await response.json()) as { resultats?: FtOffer[] };
    offers.push(...(data.resultats ?? []));
    const total = Number(response.headers.get('content-range')?.split('/')[1]);
    if (!Number.isFinite(total) || offers.length >= total) break;
  }
  return offers;
}

type QueryResult = { offers: FtOffer[] } | { error: unknown };

export class FranceTravailSource implements JobSource {
  readonly name = 'france-travail';
  private budget = new CallBudget('france-travail', 0);

  constructor(private readonly config: FranceTravailConfig = searchConfig.franceTravail) {}

  skip(): SourceSkip | null {
    if (this.config.enabled) return null;
    const reason =
      'scope api_offresdemploiv2 not granted (franceTravail.enabled = false in config/search.ts)';
    return { kind: 'pending-access', reason };
  }

  apiCalls(): ApiCalls {
    return { used: this.budget.used, max: this.budget.max };
  }

  /** Second lock: even when called by mistake, a disabled source makes no call. */
  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    if (!this.config.enabled) throw new Error('France Travail source disabled (config/search.ts)');
    this.budget = new CallBudget(
      'france-travail',
      Math.min(this.config.maxCallsPerRun, HARD_MAX_CALLS),
    );
    const token = await fetchToken(this.budget);
    const byId = new Map<string, FtOffer>();
    const errors: unknown[] = [];
    for (const query of this.config.queries) {
      if (this.budget.remaining === 0) break;
      const result = await this.searchQuery(token, query, lookbackDays);
      if ('error' in result) errors.push(result.error);
      else for (const offer of result.offers) byId.set(offer.id, offer);
    }
    if (errors.length === this.config.queries.length) throw errors[0];
    return [...byId.values()].map(toJob);
  }

  /** A failing query only loses its own results. */
  private async searchQuery(
    token: string,
    query: Record<string, string>,
    lookbackDays: number,
  ): Promise<QueryResult> {
    try {
      return { offers: await search(this.budget, token, this.criteriaFor(query, lookbackDays)) };
    } catch (error) {
      console.warn(`[france-travail] query ${JSON.stringify(query)} failed:`, error);
      return { error };
    }
  }

  private criteriaFor(query: Record<string, string>, lookbackDays: number): Record<string, string> {
    const publishedSince = PUBLISHED_SINCE_DAYS.find((days) => days >= lookbackDays) ?? 31;
    const { department, contractType } = this.config;
    return {
      ...query,
      departement: department,
      publieeDepuis: String(publishedSince),
      ...(contractType ? { typeContrat: contractType } : {}),
    };
  }
}

export const franceTravail = new FranceTravailSource();
