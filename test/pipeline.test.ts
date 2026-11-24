import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import nodemailer from 'nodemailer';
import { contractTags, truncateWords } from '../src/contract.js';
import { dedupe, fingerprint } from '../src/dedupe.js';
import { escapeHtml, excerpt, renderMail, subjectOf } from '../src/mail.js';
import { scoreJob } from '../src/score.js';
import { isSeen, loadSeen, saveSeen, seenKeys, updateSeen } from '../src/seen.js';
import { parseRecipient, sendMail } from '../src/send.js';
import { toJob as jobtechToJob } from '../src/sources/jobtech.js';
import type { AiAssessment, Job, SourceReport } from '../src/types.js';
import { canonicalUrl, cleanUrl, isAdPage, pickAdUrl } from '../src/url.js';

// Chaque offre factice a son propre lien d'annonce, dérivé de son identifiant.
const job = (overrides: Partial<Job>): Job => ({
  url: `https://arbetsformedlingen.se/platsbanken/annonser/${(overrides.id ?? 'jobtech:1').replace(/[^a-z0-9]+/gi, '-')}`,
  id: 'jobtech:1',
  source: 'jobtech',
  sourceId: '1',
  area: 'stockholm',
  title: 'Frontendutvecklare',
  company: 'Deploja AB',
  location: 'Stockholm',
  description: 'React och JavaScript.',
  publishedAt: null,
  contractType: null,
  experience: null,
  salary: null,
  llmAllowed: true,
  ...overrides,
});

const stats = { collected: 0, duplicates: 0, alreadySent: 0, excluded: 0, ineligible: 0, belowThreshold: 0, aiDropped: 0 };

test('empreinte : entreprise, intitulé et ville normalisés', () => {
  assert.equal(fingerprint(job({})), 'deploja|frontendutvecklare|stockholm');
  assert.equal(
    fingerprint(job({ company: 'Sopra Steria SAS', title: 'Développeur Full-Stack (H/F)', location: 'Mérignac, Nouvelle-Aquitaine, France', area: 'bordeaux' })),
    fingerprint(job({ company: 'SOPRA STERIA', title: 'Développeur full stack F/H', location: 'Mérignac', area: 'bordeaux' })),
  );
  assert.equal(fingerprint(job({ company: 'Nordea Bank Abp, filial i Sverige' }))?.split('|')[0], 'nordea bank');
  assert.equal(fingerprint(job({ company: 'I-Ray IT Solutions AB' }))?.split('|')[0], 'i ray it solutions');
  assert.notEqual(fingerprint(job({ location: 'Solna' })), fingerprint(job({ location: 'Stockholm' })));
  assert.equal(fingerprint(job({ company: null })), null);
});

test('dédoublonnage : la même offre sur deux plateformes ne sort qu’une fois, avec le lien de l’ATS', () => {
  const fromJobtech = job({ description: 'x'.repeat(5000) });
  const fromAts = job({ id: 'ats:greenhouse:deploja:9', source: 'ats', sourceId: 'greenhouse:deploja:9', company: 'Deploja', location: 'Stockholm, Sweden', url: 'https://deploja.se/jobs/9' });
  const other = job({ id: 'jobtech:2', title: 'Backendutvecklare' });

  const { jobs, duplicates } = dedupe([fromJobtech, fromAts, other]);

  assert.equal(duplicates, 1);
  assert.equal(jobs.length, 2);
  const merged = jobs.find((j) => j.title === 'Frontendutvecklare')!;
  assert.equal(merged.url, 'https://deploja.se/jobs/9');
  assert.deepEqual(merged.alsoKnownAs, ['jobtech:1']);
});

test('dédoublonnage : identifiants et alias, mais jamais sans nom d’entreprise', () => {
  const full = job({ id: 'jobtech:31713166' });
  const link = job({ id: 'jobtech-links:abc', source: 'jobtech-links', title: 'Autre intitulé', alsoKnownAs: ['jobtech:31713166'], description: 'extrait' });
  assert.deepEqual(dedupe([link, full]).jobs.map((j) => j.id), ['jobtech:31713166']);

  const anonymous = [job({ company: null }), job({ id: 'ats:x', source: 'ats', company: null })];
  assert.equal(dedupe(anonymous).jobs.length, 2);
  // À source égale, la description la plus longue l'emporte.
  const twins = dedupe([job({ id: 'jobtech:a', description: 'court' }), job({ id: 'jobtech:b', description: 'beaucoup plus long' })]);
  assert.deepEqual(twins.jobs.map((j) => j.id), ['jobtech:b']);
});

test('seen.json : empreintes et dates seulement, relu à l’identique', async () => {
  const sent = [job({ alsoKnownAs: ['ats:lever:deploja:7'] })];
  const seen = updateSeen({}, sent, new Date('2026-11-11T06:00:00Z'));

  assert.equal(Object.keys(seen).length, 3, 'deux identifiants + une empreinte de contenu');
  for (const [key, day] of Object.entries(seen)) {
    assert.match(key, /^[0-9a-f]{24}$/);
    assert.equal(day, '2026-11-11');
  }
  const path = join(await mkdtemp(join(tmpdir(), 'job-watch-')), 'seen.json');
  await saveSeen(seen, path);
  const file = await readFile(path, 'utf8');
  assert.doesNotMatch(file, /deploja|frontend|jobtech|stockholm/i);
  assert.deepEqual(await loadSeen(path), seen);
  assert.deepEqual(await loadSeen(join(tmpdir(), 'job-watch-absent.json')), {});
});

test('seen.json : une offre envoyée est reconnue par identifiant, par alias ou republiée sous un autre identifiant', () => {
  const seen = updateSeen({}, [job({ alsoKnownAs: ['ats:lever:deploja:7'] })], new Date('2026-11-11T06:00:00Z'));

  assert.equal(isSeen(seen, job({})), true);
  assert.equal(isSeen(seen, job({ id: 'ats:lever:deploja:7', source: 'ats', title: 'Titre changé' })), true);
  assert.equal(isSeen(seen, job({ id: 'jobtech:999' })), true, 'même entreprise, intitulé et ville');
  assert.equal(isSeen(seen, job({ id: 'jobtech:999', title: 'Backendutvecklare' })), false);
});

test('seen.json : purge à 90 jours, la date de premier envoi ne bouge pas', () => {
  const today = new Date('2026-11-11T06:00:00Z');
  const [idKey] = seenKeys(job({}));
  const seen = updateSeen({ [idKey!]: '2026-10-01', vieux: '2026-08-12', limite: '2026-08-13' }, [job({})], today);

  assert.equal(seen[idKey!], '2026-10-01');
  assert.equal('vieux' in seen, false, '91 jours : purgé');
  assert.equal(seen.limite, '2026-08-13', '90 jours : gardé');
});

test('seen.json : pour France Travail, seule l’empreinte de l’identifiant est gardée', () => {
  const ft = job({ id: 'france-travail:123ABC', source: 'france-travail', sourceId: '123ABC', llmAllowed: false });
  assert.equal(seenKeys(ft).length, 1);
  assert.equal(seenKeys(job({})).length, 2);
  const seen = updateSeen({}, [ft], new Date('2026-11-11T06:00:00Z'));
  assert.equal(isSeen(seen, { ...ft, id: 'france-travail:AUTRE' }), false, 'pas d’empreinte de contenu enregistrée');
});

test('mail : objet chiffré', () => {
  const jobs = [
    scoreJob(job({ description: 'TypeScript, React, Node.js.' })),
    scoreJob(job({ id: 'ats:1', source: 'ats', area: 'bordeaux', location: 'Bordeaux', title: 'Développeur web' })),
    scoreJob(job({ id: 'jobtech:3', title: 'Systemutvecklare', description: '' })),
  ];
  assert.equal(subjectOf(jobs), '3 offres – 1 Bordeaux, 2 Stockholm – 1 très pertinente');
  assert.equal(subjectOf([]), '0 offres – 0 Bordeaux, 0 Stockholm – 0 très pertinentes');
});

test('mail : trois blocs, Bordeaux avant Stockholm, pied technique, contenu échappé', () => {
  const jobs = [
    scoreJob(job({ title: 'Frontend <script>alert(1)</script> Developer', description: 'TypeScript, React, Node.js. Hybrid. Flytande svenska.', contractType: 'Tills vidare', salary: '45 000 kr' })),
    scoreJob(job({ id: 'ats:1', source: 'ats', area: 'bordeaux', location: 'Bordeaux', company: 'Mirakl', title: 'Développeur full-stack', description: 'TypeScript, React, Node.js.' })),
    scoreJob(job({ id: 'jobtech:3', title: 'Systemutvecklare', description: 'Node.js' })),
    scoreJob(job({ id: 'jobtech:4', title: 'Utvecklare', description: '', url: 'javascript:alert(1)' })),
  ];
  const sources: SourceReport[] = [
    { name: 'jobtech', warnings: [], status: 'ok', jobs: 205 },
    { name: 'ats', warnings: ['Knowit (teamtailor) : HTTP 503'], status: 'ok', jobs: 18 },
    { name: 'jobtech-links', warnings: [], status: 'error', error: 'HTTP 500' },
    { name: 'france-travail', warnings: [], status: 'skipped', skip: { kind: 'pending-access', reason: 'scope non accordé' } },
  ];
  const mail = renderMail({ date: new Date('2026-11-11T06:17:00Z'), jobs, sources, stats: { ...stats, collected: 228, alreadySent: 12 }, ai: null });

  const order = ['À voir en premier (2)', 'Bordeaux (1)', 'Mirakl', 'Stockholm (1)', 'À regarder (1)', 'Limite (1)', 'Détails techniques'];
  const positions = order.map((marker) => mail.html.indexOf(marker));
  assert.ok(positions.every((p) => p >= 0), `repères absents : ${order.filter((_, i) => positions[i]! < 0).join(', ')}`);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));

  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /Frontend &lt;script&gt;/);
  assert.doesNotMatch(mail.html, /href="javascript:/);
  for (const tag of ['TypeScript', 'CDI', '45 000 kr', 'hybride', 'suédois requis']) assert.ok(mail.html.includes(`>${tag}</span>`), tag);
  assert.match(mail.html, /Détail du score de base : TypeScript \(\+4\)/);
  assert.match(mail.html, /Score de base : \d+ · Score IA : non noté/);
  assert.match(mail.html, /jobtech : 205 offres/);
  assert.match(mail.html, /Knowit \(teamtailor\) : HTTP 503/);
  assert.match(mail.html, /jobtech-links : EN ERREUR — HTTP 500/);
  assert.match(mail.html, /france-travail : en attente d&#39;accès/);
  assert.match(mail.html, /IA : non utilisée/);
  assert.match(mail.html, /Exécution du 11\/11\/2026 à 07:17 \(heure de Paris\)\./);
  assert.match(mail.html, /Offres déjà connues écartées : 12\./);
  assert.match(mail.text, /\[Bordeaux\] Développeur full-stack — Mirakl/);
});

test('mail : extrait coupé sur un mot, résumé de l’IA prioritaire', () => {
  assert.equal(excerpt('  un   deux\ntrois ', 50), 'un deux trois');
  const cut = excerpt('mot '.repeat(200), 100);
  assert.ok(cut.length <= 101 && cut.endsWith('…') && !cut.includes('  '));
  assert.equal(escapeHtml(`a<b>&"'`), 'a&lt;b&gt;&amp;&quot;&#39;');

  const ai: AiAssessment = { model: 'gemini-test', pertinence: 8, niveau: 'junior_accepte', anneesExperience: null, langue: 'anglais_suffisant', employeur: 'entreprise_finale', stack: ['TypeScript'], modeTravail: 'hybride', preuveNiveau: null, resume: 'Résumé en français. Junior accepté.' };
  const withSummary = { ...scoreJob(job({ description: 'TypeScript. Texte original.' })), ai };
  const report = { byModel: { 'gemini-test': 1 }, keywordOnly: 0, forbidden: 0, requests: 1, notes: [] };
  const html = renderMail({ date: new Date(), jobs: [withSummary], sources: [], stats, ai: report }).html;
  assert.match(html, /Résumé en français\./);
  assert.doesNotMatch(html, /Texte original/);
  assert.match(html, /IA : gemini-test \(1 offres\) ; 1 requête\(s\)\./);
});

test('envoi : un seul destinataire', () => {
  assert.equal(parseRecipient(' moi@example.com '), 'moi@example.com');
  for (const bad of [undefined, '', 'a@example.com, b@example.com', 'a@example.com;b@example.com', 'pas une adresse']) {
    assert.throws(() => parseRecipient(bad));
  }
});

const ENV_KEYS = ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'MAIL_TO'] as const;
afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

const outgoing = { subject: '3 offres – 1 Bordeaux, 2 Stockholm – 1 très pertinente', html: '<p>Développeur</p>', text: 'Développeur' };

test('envoi : le message part de GMAIL_USER vers MAIL_TO, par le transport fourni', async () => {
  Object.assign(process.env, { GMAIL_USER: 'veille@example.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop', MAIL_TO: 'moi@example.com' });
  // Transport Nodemailer qui compose le message sans rien envoyer.
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const sent: Array<{ message: string }> = [];
  const result = await sendMail(outgoing, { sendMail: async (message) => sent.push(await transport.sendMail(message)) });

  assert.deepEqual(result, { sent: true });
  const message = JSON.parse(sent[0]!.message) as { from: { address: string }; to: Array<{ address: string }>; subject: string; html: string; text: string };
  assert.equal(message.from.address, 'veille@example.com');
  assert.deepEqual(message.to.map((to) => to.address), ['moi@example.com']);
  assert.equal(message.subject, outgoing.subject);
  assert.equal(message.html, outgoing.html);
  assert.equal(message.text, outgoing.text);
});

test('envoi : un échec SMTP, des identifiants absents ou plusieurs destinataires donnent sent: false sans rien lever', async () => {
  const failing = { sendMail: async () => Promise.reject(new Error('Invalid login: 535 Username and Password not accepted')) };
  let calls = 0;
  const counting = { sendMail: async () => void calls++ };

  assert.deepEqual(await sendMail(outgoing, counting), { sent: false, reason: 'GMAIL_USER / GMAIL_APP_PASSWORD / MAIL_TO absents' });

  Object.assign(process.env, { GMAIL_USER: 'veille@example.com', GMAIL_APP_PASSWORD: 'secret', MAIL_TO: 'a@example.com, b@example.com' });
  assert.deepEqual(await sendMail(outgoing, counting), { sent: false, reason: 'MAIL_TO doit contenir une seule adresse mail' });
  assert.equal(calls, 0);

  process.env.MAIL_TO = 'moi@example.com';
  const failed = await sendMail(outgoing, failing);
  assert.equal(failed.sent, false);
  assert.match(failed.sent ? '' : failed.reason, /535/);
});

// --- Corrections du 11/11/2026, sur des liens et libellés réels ---

const FILED = 'https://careers.filed.com/jobs/8225314-fullstack-developer-python-react';

test('dédoublonnage par lien : deux offres vers la même annonce n’en font qu’une', () => {
  // « Fullstack-utvecklare till Filed » et « Senior Fullstack-utvecklare till Filed » : deux annonces
  // Platsbanken, un seul lien careers.filed.com.
  const regular = job({ id: 'jobtech:31716477', title: 'Fullstack-utvecklare till Filed', company: 'Filed AB', url: FILED, description: 'x'.repeat(4311) });
  const senior = job({ id: 'jobtech:31716456', title: 'Senior Fullstack-utvecklare till Filed', company: 'Filed AB', url: `${FILED}/applications/new?promotion=2291000-arbetsformedlingen`, description: 'x'.repeat(4749) });
  const other = job({ id: 'jobtech:3', title: 'Backendutvecklare', company: 'Filed AB', url: 'https://careers.filed.com/jobs/8225999-backend' });

  const { jobs, duplicates } = dedupe([regular, senior, other]);

  assert.equal(duplicates, 1);
  assert.deepEqual(jobs.map((j) => j.id).sort(), ['jobtech:3', 'jobtech:31716456']);
  assert.deepEqual(jobs.find((j) => j.id === 'jobtech:31716456')?.alsoKnownAs, ['jobtech:31716477']);

  assert.equal(canonicalUrl(`https://www.careers.filed.com/jobs/8225314-fullstack-developer-python-react/?utm_source=x#apply`), canonicalUrl(FILED));
  // Une liste d'offres ou un formulaire partagé n'identifie pas une annonce : pas de fusion.
  const listing = [job({ id: 'jobtech:10', title: 'A', url: 'https://leovegasgroup.com/careers/open-positions/' }), job({ id: 'jobtech:11', title: 'B', url: 'https://leovegasgroup.com/careers/open-positions/' })];
  assert.equal(dedupe(listing).jobs.length, 2);
});

test('liens : vers l’annonce, sans suffixe de formulaire ni paramètres de suivi', () => {
  assert.equal(cleanUrl('https://career.deploja.se/jobs/8703854-frontendutvecklare/applications/new?promotion=2291277-arbetsformedlingen'), 'https://career.deploja.se/jobs/8703854-frontendutvecklare');
  assert.equal(cleanUrl('https://needo.se/lediga-jobb/3313-software-engineer-till-rasta-lake-systems/?pnty_src=platsbanken'), 'https://needo.se/lediga-jobb/3313-software-engineer-till-rasta-lake-systems/');
  // Les paramètres qui identifient l'annonce restent, dans leur forme d'origine.
  assert.equal(cleanUrl('https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483&utm_medium=talentech_publishing&utm_source=jobtip'), 'https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483');
  assert.equal(cleanUrl('https://tng.zerolime.se/ams/?f9542afd-e9cd-435d-8063-eea383202dc7&utm_source=AMS'), 'https://tng.zerolime.se/ams/?f9542afd-e9cd-435d-8063-eea383202dc7');
  assert.equal(cleanUrl('https://isgnordic.weselect.com/p/73142-projektledare?utm_source=ams#apply-form'), 'https://isgnordic.weselect.com/p/73142-projektledare');
  assert.equal(cleanUrl('pas une url'), 'pas une url');

  for (const form of [
    'https://recruit.agile.nu/apply/jp-4e3b814ae3b7b1fd?source=platsbanken',
    'https://pnty-apply.ponty-system.se/quest?id=8690&pnty_src=platsbanken',
    'https://su.varbi.com/se/what:job/jobID:987582/type:job/where:125/apply:1',
    'https://apply.recman.page/job_post.php?id=492860&apply_only&sub_id=1227&path=ams',
    'https://www.adecco.com/sv-se/ansok?zlid=bed08cdf',
    'https://leovegasgroup.com/careers/open-positions/',
  ]) {
    assert.equal(isAdPage(form), false, form);
  }
  assert.equal(isAdPage('https://www.fi.se/sv/lediga-jobb/?rmpage=job&rmjob=2483'), true);
  assert.equal(isAdPage('https://ericsson-ab.contactrh.com/jobs/9669/44569213'), true);
});

test('liens : un lien de candidature qui n’est pas une annonce cède la place à la page de la source', () => {
  const platsbanken = 'https://arbetsformedlingen.se/platsbanken/annonser/31718709';
  assert.equal(pickAdUrl('https://recruit.agile.nu/apply/jp-4e3b814ae3b7b1fd?source=platsbanken', platsbanken), platsbanken);
  assert.equal(pickAdUrl(null, platsbanken), platsbanken);
  assert.equal(pickAdUrl(`${FILED}/applications/new?promotion=1`, platsbanken), FILED);

  // Dans la source JobTech.
  const hit = { id: '31718709', headline: 'Utvecklare', webpage_url: platsbanken };
  assert.equal(jobtechToJob({ ...hit, application_details: { url: 'https://su.varbi.com/se/what:job/jobID:987582/type:job/where:125/apply:1' } }).url, platsbanken);
  assert.equal(jobtechToJob({ ...hit, application_details: { url: 'https://jobb.xamera.se/jobs/8683808-junior-utvecklare-inom-6g-simulering/applications/new?promotion=2291593-arbetsformedlingen' } }).url, 'https://jobb.xamera.se/jobs/8683808-junior-utvecklare-inom-6g-simulering');
});

test('contrat : étiquettes normalisées en français, jamais coupées au milieu d’un mot', () => {
  // Libellés réels de JobTech (type – durée – temps de travail) et des ATS.
  assert.deepEqual(contractTags('Tillsvidareanställning (inkl. eventuell provanställning) – Tills vidare – Heltid'), ['CDI', 'Temps plein']);
  assert.deepEqual(contractTags('Vanlig anställning – Tills vidare – Heltid'), ['CDI', 'Temps plein']);
  assert.deepEqual(contractTags('Permanent'), ['CDI']);
  assert.deepEqual(contractTags('Visstidsanställning'), ['CDD']);
  assert.deepEqual(contractTags('Tidsbegränsad anställning – 6 månader – upp till 12 månader – Heltid'), ['CDD 6 mois à 12 mois', 'Temps plein']);
  assert.deepEqual(contractTags('Tidsbegränsad anställning – 12 månader – upp till 2 år – Heltid'), ['CDD 12 mois à 2 ans', 'Temps plein']);
  for (const fullTime of ['FullTime', 'FULL_TIME', 'Full-time', 'Heltid']) assert.deepEqual(contractTags(fullTime), ['Temps plein']);
  assert.deepEqual(contractTags(null), []);

  // Libellé inconnu : gardé, raccourci sur un mot entier.
  assert.deepEqual(contractTags('Anställningsform enligt överenskommelse med arbetsgivaren'), ['Anställningsform enligt överenskommelse…']);
  assert.equal(truncateWords('Tillsvidareanställning (inkl. eventuell provanställning)', 40), 'Tillsvidareanställning (inkl. eventuell…');
  assert.equal(truncateWords('Anticonstitutionnellement long', 10), 'Anticonstitutionnellement…');
  assert.equal(truncateWords('court', 10), 'court');
});

test('mail : le bloc « Limite » tient en une ligne par offre, les autres blocs restent détaillés', () => {
  const detailed = scoreJob(job({ id: 'jobtech:20', title: 'Frontend Engineer', company: 'Legora', description: 'TypeScript, React, Node.js. Texte détaillé.', contractType: 'Tills vidare – Heltid' }));
  const limit = scoreJob(job({ id: 'jobtech:21', title: 'Systemutvecklare Sparx', company: 'Soros Consulting AB', location: 'Solna', description: 'Texte du bloc limite. Hybrid.', contractType: 'Tills vidare – Heltid' }));
  assert.equal(detailed.block, 'top');
  assert.equal(limit.block, 'limite');

  const html = renderMail({ date: new Date(), jobs: [limit, detailed], sources: [], stats, ai: null }).html;
  const [detailedPart, limitPart] = html.split('Limite (1)') as [string, string];

  assert.match(detailedPart, /Texte détaillé/);
  assert.ok(detailedPart.includes('>CDI</span>') && detailedPart.includes('>Temps plein</span>'));
  assert.match(detailedPart, /Score de base : 15 · Score IA : non noté/);
  assert.match(detailedPart, /Détail du score de base : TypeScript/);

  const row = limitPart.slice(limitPart.indexOf('Systemutvecklare Sparx') - 200, limitPart.indexOf('Détails techniques'));
  assert.match(row, /<a href="https:\/\/arbetsformedlingen\.se\/platsbanken\/annonser\/jobtech-21"[^>]*>Systemutvecklare Sparx<\/a>/);
  assert.match(row, /Soros Consulting AB · Solna/);
  assert.match(row, /Score de base : 3 · Score IA : non noté/);
  assert.doesNotMatch(row, /Texte du bloc limite|CDI|hybride|Développeur \(\+2\)/);
  assert.equal(row.split('<tr>').length - 1, 1, 'une seule ligne de tableau');
});

test('dédoublonnage par lien : à lien identique, l’offre la mieux notée est gardée et l’autre intitulé est mentionné', () => {
  // Cas réel Filed : la version « Senior » a la description la plus longue mais est plafonnée à 4.
  const stack = 'TypeScript, React. ';
  const regular = scoreJob(job({ id: 'jobtech:31716477', title: 'Fullstack-utvecklare till Filed', company: 'Filed AB', url: FILED, description: stack }));
  const senior = scoreJob(job({ id: 'jobtech:31716456', title: 'Senior Fullstack-utvecklare till Filed', company: 'Filed AB', url: FILED, description: stack + 'x'.repeat(500) }));
  assert.ok(regular.score > senior.score && senior.description.length > regular.description.length);

  for (const input of [[regular, senior], [senior, regular]]) {
    const { jobs, duplicates } = dedupe(input, (j) => j.score);
    assert.equal(duplicates, 1);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]!.id, 'jobtech:31716477');
    assert.equal(jobs[0]!.block, 'top');
    assert.deepEqual(jobs[0]!.alsoKnownAs, ['jobtech:31716456']);
    assert.deepEqual(jobs[0]!.otherTitles, ['Senior Fullstack-utvecklare till Filed']);
  }

  const [kept] = dedupe([regular, senior], (j) => j.score).jobs;
  const html = renderMail({ date: new Date(), jobs: [kept!], sources: [], stats, ai: null }).html;
  assert.match(html, /Fullstack-utvecklare till Filed<\/a>\s*<div[^>]*>aussi publiée sous : Senior Fullstack-utvecklare till Filed<\/div>/);
  // seen.json retient les deux identifiants : la version écartée ne reviendra pas demain.
  assert.equal(isSeen(updateSeen({}, [kept!], new Date()), senior), true);
});

test('dédoublonnage : hors lien identique, le score ne départage pas, et un même intitulé n’est pas mentionné', () => {
  // Cas réel I-Ray : l'extrait de JobAd Links (743 caractères) était mieux noté que l'annonce complète.
  const full = scoreJob(job({ id: 'jobtech:31703303', title: 'Systemutvecklare', company: 'I-Ray IT Solutions AB', description: `Senior. 10 års erfarenhet. ${'x'.repeat(5000)}` }));
  const brief = scoreJob(job({ id: 'jobtech-links:05d8', source: 'jobtech-links', title: 'Systemutvecklare (m/f/d)', company: 'I-Ray IT Solutions', description: 'React.' }));
  assert.ok(brief.score > full.score);

  const { jobs } = dedupe([brief, full], (j) => j.score);
  assert.deepEqual(jobs.map((j) => j.id), ['jobtech:31703303']);
  assert.equal(jobs[0]!.otherTitles, undefined);
  assert.doesNotMatch(renderMail({ date: new Date(), jobs, sources: [], stats, ai: null }).html, /aussi publiée sous/);
});

test('contrat : seul « tills vidare » donne CDI, une durée seule n’est pas un CDD', () => {
  // « Vanlig anställning – 6 månader eller längre » : 42 offres le 11/11/2026, souvent une période d'essai.
  assert.deepEqual(contractTags('Vanlig anställning – 6 månader eller längre – Heltid'), ['6 mois ou plus', 'Temps plein']);
  assert.deepEqual(contractTags('Vanlig anställning – 6 månader eller längre – Deltid'), ['6 mois ou plus', 'Temps partiel']);
  assert.deepEqual(contractTags('Vanlig anställning – 12 månader – upp till 2 år – Heltid'), ['12 mois à 2 ans', 'Temps plein']);
  assert.deepEqual(contractTags('Vanlig anställning – 11 dagar – upp till 3 månader – Heltid'), ['11 jours à 3 mois', 'Temps plein']);
  assert.deepEqual(contractTags('Sommarjobb / feriejobb – 6 månader eller längre – Heltid'), ['6 mois ou plus', 'Temps plein', "Job d'été"]);
  // « Tills vidare » l'emporte sur toute durée.
  assert.deepEqual(contractTags('Vanlig anställning – Tills vidare – Heltid'), ['CDI', 'Temps plein']);
  // CDD seulement quand la source le dit.
  for (const explicit of ['Visstidsanställning', 'Vikariat', 'Fixed-term', 'Temporary']) assert.deepEqual(contractTags(explicit), ['CDD'], explicit);
  assert.deepEqual(contractTags('Visstidsanställning – 6 månader eller längre'), ['CDD 6 mois ou plus']);
  // « Contract » seul est ambigu : gardé tel quel.
  assert.deepEqual(contractTags('Contract'), ['Contract']);
});
