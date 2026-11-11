import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreJob } from '../src/score.js';
import type { Job } from '../src/types.js';

// Intitulés et entreprises : offres réelles collectées le 11/11/2026. Les descriptions sont réduites
// aux mots qui avaient déclenché les règles ce jour-là.
const score = (title: string, description = '', company = 'ACME') =>
  scoreJob({
    id: 'jobtech:1',
    source: 'jobtech',
    sourceId: '1',
    area: 'stockholm',
    title,
    company,
    location: 'Stockholm',
    description,
    url: 'https://example.com',
    publishedAt: null,
    contractType: null,
    experience: null,
    salary: null,
    llmAllowed: true,
  } satisfies Job);

const labels = (job: ReturnType<typeof score>) => job.reasons.join(' | ');

test('1. sans règle de stack ni intitulé de développeur, une offre n’est jamais retenue', () => {
  // IT-support, Quattro : seules des règles de contexte se déclenchaient.
  const support = score(
    'IT-support med fokus på leverantörssupport och systemförvaltning',
    'Hybrid arbetsplats. Working language is English. Du förstår användarbehov.',
    'Quattro Bemanning & Rekrytering AB',
  );
  assert.ok(support.score >= 1, 'le contexte donne bien des points');
  assert.equal(support.eligible, false);
  assert.equal(support.block, null);

  // La stack dans la description suffit à entrer…
  assert.equal(score('IT-konsult', 'Vi arbetar med TypeScript.').eligible, true);
  // … un intitulé de développeur aussi, même sans description.
  assert.equal(score('Software Engineer till Råsta Lake Systems').block, 'limite');
});

test('2. les mots composés suédois sont reconnus dans l’intitulé', () => {
  // Frontendutvecklare, Deploja : ni « Front / back » ni « Développeur » ne se déclenchaient.
  const frontend = score('Frontendutvecklare', '', 'Deploja AB');
  assert.match(labels(frontend), /Front \/ back \(\+3\)/);
  assert.match(labels(frontend), /Développeur \(\+2\)/);
  assert.equal(frontend.block, 'aRegarder');

  assert.match(labels(score('Backendutvecklare')), /Front \/ back/);
  assert.match(labels(score('Fullstackutvecklare')), /Full-stack \(\+4\)/);
  assert.match(labels(score('Systemutvecklare')), /Développeur/);

  // Atlassian Lösningsarkitekt, HiQ : « arkitekt » collé n'était pas vu comme senior.
  const architect = score('Atlassian Lösningsarkitekt', 'Vi använder JavaScript.', 'HiQ');
  assert.match(labels(architect), /Senior \(-6\)/);
  assert.equal(architect.block, null);

  // « Affärsutvecklare » (business developer) n'est pas un développeur.
  assert.equal(score('Affärsutvecklare').eligible, false);
});

test('3. « engelska » seul ne vaut plus « anglais comme langue de travail »', () => {
  assert.doesNotMatch(labels(score('Systemutvecklare', 'Du talar svenska och engelska.')), /Anglais/);
  assert.match(labels(score('Systemutvecklare', 'Our working language is English.')), /Anglais comme langue de travail \(\+1\)/);
});

test('4. un intitulé senior annule le bonus junior de la description et plafonne au bloc « Limite »', () => {
  const description = 'TypeScript, React. Du jobbar med både junior och senior kollegor.';

  // Senior Fullstack-utvecklare, Filed : arrivait dans le premier bloc avec 10 points.
  const senior = score('Senior Fullstack-utvecklare till Filed', description, 'Filed AB');
  assert.match(labels(senior), /Junior \/ débutant accepté \(annulé : intitulé senior\)/);
  assert.match(labels(senior), /Plafonné à 4/);
  assert.equal(senior.score, 4);
  assert.equal(senior.block, 'limite');

  // La même annonce sans « Senior » dans l'intitulé garde son bonus et son bloc.
  const regular = score('Fullstack-utvecklare till Filed', description, 'Filed AB');
  assert.match(labels(regular), /Junior \/ débutant accepté \(\+4\)/);
  assert.equal(regular.block, 'top');

  // « Junior » dans l'intitulé lui-même n'est pas annulé.
  assert.match(labels(score('Junior/Senior Developer')), /Junior \/ débutant accepté \(\+4\)/);
  // Lead et architecte plafonnent aussi.
  assert.equal(score('Lead Frontend Developer', 'TypeScript, React, Node.js, Next.js, JavaScript.').block, 'limite');
  assert.equal(score('Seniora utvecklare', description).block, 'limite');
});

test('5. un intitulé centré sur une autre techno plafonne au bloc « Limite »', () => {
  // Java Developer, Friday Väst : la stack citée en description lui donnait 10 points.
  const java = score(
    'Java Developer – Digital Banking',
    'TypeScript, React, JavaScript. You understand user needs. Fluent in English.',
    'Friday Väst AB',
  );
  assert.match(labels(java), /Poste centré autre techno \(-5\)/);
  assert.match(labels(java), /Plafonné à 4 au lieu de 10 \(intitulé autre techno\)/);
  assert.equal(java.block, 'limite');

  // Formes composées suédoises et autres technos pénalisées.
  const stack = 'TypeScript, React, Node.js, Next.js, JavaScript.';
  assert.equal(score('Javautvecklare', stack).block, 'limite');
  assert.equal(score('Android-utvecklare', stack).block, 'limite');
  assert.equal(score('Python Developer', stack).block, 'limite');
  assert.equal(score('iOS Developer', stack).block, 'limite');

  // Sans techno étrangère dans l'intitulé, pas de plafond.
  assert.equal(score('Frontend Engineer', stack).block, 'top');
});

test('6. « engineer » ou « ingenjör » avec un signal junior dans l’intitulé rend l’offre éligible', () => {
  // AI-Native CI/CD Engineer | Early Career Program, Ericsson : écartée faute d'intitulé de développeur.
  const early = score('AI-Native CI/CD Engineer | Early Career Program', 'Join our early career program.', 'Ericsson AB');
  assert.match(labels(early), /Ingénieur junior \(intitulé\)/);
  assert.match(labels(early), /Junior \/ débutant accepté \(\+4\)/);
  assert.equal(early.eligible, true);
  assert.equal(early.block, 'limite');

  assert.equal(score('Nyexaminerad mjukvaruingenjör').eligible, true);
  assert.equal(score('Graduate Engineer').eligible, true);
  // Sans signal junior dans l'intitulé, « engineer » ne suffit pas, même si la description dit « junior ».
  assert.equal(score('Cloud Engineer till GS1 Sweden', 'Junior eller senior, alla är välkomna.').eligible, false);
  // Un signal junior sans « engineer » ne suffit pas non plus.
  assert.equal(score('Junior 1st line support till vår kund!').eligible, false);
});

test('7. PL/SQL et SQL dans l’intitulé comptent comme une autre techno', () => {
  // Backend Utvecklare PL/SQL, Trav och Galopp : arrivait dans « À regarder » avec 5 points.
  const plsql = score('Backend Utvecklare PL/SQL', '', 'Aktiebolaget Trav och Galopp');
  assert.match(labels(plsql), /Poste centré autre techno \(-5\)/);
  assert.equal(plsql.block, null);

  const stack = 'TypeScript, React, Node.js, Next.js, JavaScript.';
  assert.equal(score('Backend Utvecklare PL/SQL', stack).block, 'limite');
  assert.equal(score('SQL Developer', stack).block, 'limite');
  // MySQL ou PostgreSQL cités dans un intitulé ne déclenchent pas la règle.
  assert.doesNotMatch(labels(score('Backend Developer (Node.js, PostgreSQL)', stack)), /autre techno/);
});
