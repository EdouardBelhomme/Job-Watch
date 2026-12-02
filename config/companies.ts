/**
 * Companies whose public ATS job board is read by src/sources/ats. Every entry was validated by
 * a real call without location filter; see docs/sources.md to add one.
 */
import type { Area } from '../src/types.js';

/**
 * `site` identifies the career site:
 * - greenhouse: board token (boards.greenhouse.io/<site>)
 * - lever, lever-eu: site name (jobs.lever.co/<site> or jobs.eu.lever.co/<site>)
 * - ashby: page name (jobs.ashbyhq.com/<site>)
 * - smartrecruiters: case-sensitive company id (careers.smartrecruiters.com/<site>)
 * - teamtailor: host name of the career site (<site>/jobs.json must answer)
 */
export type Ats = 'greenhouse' | 'lever' | 'lever-eu' | 'ashby' | 'smartrecruiters' | 'teamtailor';

export interface Company {
  name: string;
  ats: Ats;
  site: string;
  /** Areas where this company is of interest; postings elsewhere are dropped. */
  areas: Area[];
}

export const companies: Company[] = [
  { name: 'Sopra Steria', ats: 'smartrecruiters', site: 'SopraSteria1', areas: ['bordeaux'] },
  { name: 'Devoteam', ats: 'smartrecruiters', site: 'Devoteam', areas: ['bordeaux'] },
  {
    name: 'Ubisoft',
    ats: 'smartrecruiters',
    site: 'Ubisoft2',
    areas: ['bordeaux', 'stockholm'],
  },
  { name: 'ALTEN', ats: 'smartrecruiters', site: 'ALTEN', areas: ['bordeaux'] },
  { name: 'Mirakl', ats: 'greenhouse', site: 'mirakl', areas: ['bordeaux'] },
  { name: 'Pennylane', ats: 'ashby', site: 'pennylane', areas: ['bordeaux'] },
  { name: 'Alan', ats: 'ashby', site: 'alan', areas: ['bordeaux'] },
  { name: 'Pigment', ats: 'lever', site: 'pigment', areas: ['bordeaux', 'stockholm'] },
  { name: 'Back Market', ats: 'ashby', site: 'backmarket', areas: ['bordeaux'] },
  { name: 'Talan', ats: 'smartrecruiters', site: 'talan', areas: ['bordeaux'] },
  { name: 'Zenika', ats: 'teamtailor', site: 'jobs.zenika.com', areas: ['bordeaux'] },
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
  {
    name: 'Keystone Education Group',
    ats: 'teamtailor',
    site: 'careers.keg.com',
    areas: ['stockholm'],
  },
];
