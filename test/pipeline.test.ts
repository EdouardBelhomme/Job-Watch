import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import nodemailer from 'nodemailer';
import { dedupe, fingerprint } from '../src/dedupe.js';
import { escapeHtml, excerpt, renderMail, subjectOf } from '../src/mail.js';
import { scoreJob } from '../src/score.js';
import { isSeen, loadSeen, saveSeen, seenKeys, updateSeen } from '../src/seen.js';
import { parseRecipient, sendMail } from '../src/send.js';
import type { Job, SourceReport } from '../src/types.js';

const job = (overrides: Partial<Job>): Job => ({
  id: 'jobtech:1',
  source: 'jobtech',
  sourceId: '1',
  area: 'stockholm',
  title: 'Frontendutvecklare',
  company: 'Deploja AB',
  location: 'Stockholm',
  description: 'React och JavaScript.',
  url: 'https://arbetsformedlingen.se/platsbanken/annonser/1',
  publishedAt: null,
  contractType: null,
  experience: null,
  salary: null,
  llmAllowed: true,
  ...overrides,
});

const stats = { collected: 0, duplicates: 0, alreadySent: 0, excluded: 0, ineligible: 0, belowThreshold: 0 };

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
  for (const tag of ['TypeScript', 'Tills vidare', '45 000 kr', 'hybride', 'suédois requis']) assert.ok(mail.html.includes(`>${tag}</span>`), tag);
  assert.match(mail.html, /Score \d+ · TypeScript \(\+4\)/);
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

  const withSummary = { ...scoreJob(job({ description: 'TypeScript. Texte original.' })), summary: 'Résumé en français.' };
  const html = renderMail({ date: new Date(), jobs: [withSummary], sources: [], stats, ai: 'gemini-test' }).html;
  assert.match(html, /Résumé en français\./);
  assert.doesNotMatch(html, /Texte original/);
  assert.match(html, /IA : gemini-test\./);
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
