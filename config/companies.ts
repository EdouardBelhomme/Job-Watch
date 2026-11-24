import type { Area } from '../src/types.js';

/**
 * ATS interrogés par src/sources/ats.ts. `site` est l'identifiant du site carrières :
 *  - greenhouse      : jeton du board (boards.greenhouse.io/<site>)
 *  - lever, lever-eu : nom du site (jobs.lever.co/<site> ou jobs.eu.lever.co/<site>)
 *  - ashby           : nom de la page (jobs.ashbyhq.com/<site>)
 *  - smartrecruiters : identifiant d'entreprise (careers.smartrecruiters.com/<site>), sensible à la casse
 *  - teamtailor      : nom d'hôte du site carrières (<site>/jobs.json doit répondre)
 */
export type Ats = 'greenhouse' | 'lever' | 'lever-eu' | 'ashby' | 'smartrecruiters' | 'teamtailor';

export interface Company {
  name: string;
  ats: Ats;
  site: string;
  /** Zones où cette entreprise nous intéresse. Les offres situées ailleurs sont écartées. */
  areas: Area[];
}

/**
 * Liste d'amorçage : identifiants vérifiés le 11/11/2026 (le site répond et publie des offres dans
 * la zone). À compléter avec tes entreprises cibles, surtout pour Bordeaux.
 */
export const companies: Company[] = [
  // --- Bordeaux et Gironde ---
  { name: 'Sopra Steria', ats: 'smartrecruiters', site: 'SopraSteria1', areas: ['bordeaux'] },
  { name: 'Devoteam', ats: 'smartrecruiters', site: 'Devoteam', areas: ['bordeaux'] },
  { name: 'Ubisoft', ats: 'smartrecruiters', site: 'Ubisoft2', areas: ['bordeaux', 'stockholm'] },
  { name: 'ALTEN', ats: 'smartrecruiters', site: 'ALTEN', areas: ['bordeaux'] },
  { name: 'Mirakl', ats: 'greenhouse', site: 'mirakl', areas: ['bordeaux'] },
  { name: 'Pennylane', ats: 'ashby', site: 'pennylane', areas: ['bordeaux'] },
  { name: 'Alan', ats: 'ashby', site: 'alan', areas: ['bordeaux'] },
  { name: 'Pigment', ats: 'lever', site: 'pigment', areas: ['bordeaux', 'stockholm'] },
  // Ajoutés le 24/11/2026 : seuls employeurs trouvés avec des offres à Bordeaux parmi ~100 testés.
  { name: 'Back Market', ats: 'ashby', site: 'backmarket', areas: ['bordeaux'] },
  { name: 'Talan', ats: 'smartrecruiters', site: 'talan', areas: ['bordeaux'] },
  { name: 'Zenika', ats: 'teamtailor', site: 'jobs.zenika.com', areas: ['bordeaux'] },

  // --- Stockholm et alentours ---
  { name: 'Spotify', ats: 'lever', site: 'spotify', areas: ['stockholm'] },
  { name: 'Lovable', ats: 'ashby', site: 'lovable', areas: ['stockholm'] },
  { name: 'Legora', ats: 'ashby', site: 'legora', areas: ['stockholm'] },
  { name: 'Truecaller', ats: 'greenhouse', site: 'truecaller', areas: ['stockholm'] },
  { name: 'Yubico', ats: 'greenhouse', site: 'yubico', areas: ['stockholm'] },
  { name: 'Mentimeter', ats: 'greenhouse', site: 'mentimeter', areas: ['stockholm'] },
  { name: 'Adyen', ats: 'greenhouse', site: 'adyen', areas: ['stockholm'] },
  { name: 'Wolt', ats: 'greenhouse', site: 'wolt', areas: ['stockholm'] },
  { name: 'Evolution', ats: 'smartrecruiters', site: 'Evolution', areas: ['stockholm'] },
  { name: 'Knowit', ats: 'teamtailor', site: 'career.knowit.se', areas: ['stockholm'] },
  { name: 'HiQ', ats: 'teamtailor', site: 'career.hiq.se', areas: ['stockholm'] },
  { name: 'Anyfin', ats: 'teamtailor', site: 'career.anyfin.com', areas: ['stockholm'] },
  { name: 'Qliro', ats: 'teamtailor', site: 'career.qliro.com', areas: ['stockholm'] },
  { name: 'Avanza', ats: 'teamtailor', site: 'career.avanza.se', areas: ['stockholm'] },
  { name: 'Hemnet', ats: 'teamtailor', site: 'career.hemnet.se', areas: ['stockholm'] },
  { name: 'Teamtailor', ats: 'teamtailor', site: 'career.teamtailor.com', areas: ['stockholm'] },
  // Validé le 17/11/2026 (8 offres). Domaine propre : les liens sont ceux que JobTech reçoit,
  // donc le dédoublonnage par lien garde la version ATS, à description complète.
  { name: 'Keystone Education Group', ats: 'teamtailor', site: 'careers.keg.com', areas: ['stockholm'] },
];
