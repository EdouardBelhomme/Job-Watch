/** Sources called on every run, in the order of the summary and of the mail footer. */
import type { JobSource } from '../types.js';
import { ats } from './ats/index.js';
import { franceTravail } from './franceTravail.js';
import { jobtech } from './jobtech.js';
import { jobtechLinks } from './jobtechLinks.js';

export const sources: JobSource[] = [jobtech, jobtechLinks, ats, franceTravail];
