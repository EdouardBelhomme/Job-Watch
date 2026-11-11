import { searchConfig } from '../../config/search.js';
import { CallBudget } from '../http.js';
import { sourcePolicies } from '../policy.js';
import type { FetchContext, Job, JobSource } from '../types.js';

// API « Offres d'emploi v2 » de France Travail. Elle n'est plus en libre-service : l'accès se
// demande, et la source reste désactivée (config/search.ts) tant qu'il n'est pas accordé.
// Engagements pris dans la demande d'accès : voir src/policy.ts.
/** Plafond absolu par exécution, quel que soit config/search.ts (engagement : < 20 appels par jour). */
const HARD_MAX_CALLS = 9;
const TOKEN_URL = 'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire';
const SEARCH_URL = 'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search';
const SCOPE = 'api_offresdemploiv2 o2dsoffre';
const PAGE_SIZE = 150; // maximum par page
const MAX_FIRST_INDEX = 1000; // l'API refuse un premier indice supérieur
/** Valeurs acceptées par le paramètre publieeDepuis (en jours). */
const PUBLIEE_DEPUIS = [1, 3, 7, 14, 31];

export interface FtOffre {
  id: string;
  intitule?: string;
  description?: string;
  dateCreation?: string;
  typeContrat?: string;
  typeContratLibelle?: string;
  experienceLibelle?: string;
  lieuTravail?: { libelle?: string };
  entreprise?: { nom?: string };
  salaire?: { libelle?: string };
  origineOffre?: { urlOrigine?: string; partenaires?: Array<{ url?: string }> };
}

async function getToken(budget: CallBudget): Promise<string> {
  const clientId = process.env.FRANCE_TRAVAIL_CLIENT_ID;
  const clientSecret = process.env.FRANCE_TRAVAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('FRANCE_TRAVAIL_CLIENT_ID / FRANCE_TRAVAIL_CLIENT_SECRET manquants');
  }
  const res = await budget.request(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: SCOPE,
    }),
  });
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

export function toJob(offre: FtOffre): Job {
  // Offre d'un site partenaire : on préfère le lien d'origine à la page France Travail.
  const partnerUrl = offre.origineOffre?.partenaires?.find((p) => p.url)?.url;
  return {
    id: `france-travail:${offre.id}`,
    source: 'france-travail',
    sourceId: offre.id,
    area: 'bordeaux',
    title: offre.intitule?.trim() ?? '(sans titre)',
    company: offre.entreprise?.nom ?? null,
    location: offre.lieuTravail?.libelle ?? 'Gironde',
    description: offre.description ?? '',
    url: partnerUrl ?? offre.origineOffre?.urlOrigine ?? `https://candidat.francetravail.fr/offres/recherche/detail/${offre.id}`,
    publishedAt: offre.dateCreation ?? null,
    contractType: offre.typeContratLibelle ?? offre.typeContrat ?? null,
    experience: offre.experienceLibelle ?? null,
    salary: offre.salaire?.libelle ?? null,
    llmAllowed: sourcePolicies['france-travail'].llmAllowed,
  };
}

/** Une recherche paginée. L'en-tête Content-Range (« offres 0-149/523 ») donne le total. */
async function search(budget: CallBudget, token: string, criteria: Record<string, string>): Promise<FtOffre[]> {
  const offres: FtOffre[] = [];

  for (let first = 0; first <= MAX_FIRST_INDEX; first += PAGE_SIZE) {
    if (budget.remaining === 0) {
      console.warn(`[france-travail] budget de ${budget.max} appels atteint, pagination interrompue`);
      break;
    }
    const params = new URLSearchParams({ ...criteria, range: `${first}-${first + PAGE_SIZE - 1}` });
    const res = await budget.request(`${SEARCH_URL}?${params}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (res.status === 204) break; // aucun résultat

    const data = (await res.json()) as { resultats?: FtOffre[] };
    offres.push(...(data.resultats ?? []));

    const total = Number(res.headers.get('content-range')?.split('/')[1]);
    if (!Number.isFinite(total) || offres.length >= total) break;
  }

  return offres;
}

let budget = new CallBudget('france-travail', 0);

export const franceTravail: JobSource = {
  name: 'france-travail',

  skip() {
    if (searchConfig.franceTravail.enabled) return null;
    return {
      kind: 'pending-access',
      reason: "scope api_offresdemploiv2 non accordé (franceTravail.enabled = false dans config/search.ts)",
    };
  },

  apiCalls: () => ({ used: budget.used, max: budget.max }),

  async fetchJobs({ lookbackDays }: FetchContext): Promise<Job[]> {
    const { enabled, maxCallsPerRun, departement, queries, typeContrat } = searchConfig.franceTravail;
    // Second verrou : même appelée par erreur, une source désactivée n'émet aucun appel.
    if (!enabled) throw new Error('Source France Travail désactivée (config/search.ts)');

    budget = new CallBudget('france-travail', Math.min(maxCallsPerRun, HARD_MAX_CALLS));
    const publieeDepuis = PUBLIEE_DEPUIS.find((d) => d >= lookbackDays) ?? 31;
    const token = await getToken(budget);

    const byId = new Map<string, FtOffre>();
    const errors: unknown[] = [];

    for (const query of queries) {
      if (budget.remaining === 0) break;
      try {
        const offres = await search(budget, token, {
          ...query,
          departement,
          publieeDepuis: String(publieeDepuis),
          ...(typeContrat ? { typeContrat } : {}),
        });
        for (const offre of offres) byId.set(offre.id, offre);
      } catch (err) {
        errors.push(err);
        console.warn(`[france-travail] requête ${JSON.stringify(query)} en échec :`, err);
      }
    }

    if (errors.length === queries.length) throw errors[0];
    return [...byId.values()].map(toJob);
  },
};
