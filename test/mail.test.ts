/** Rendering of the digest mail: subject, blocks, rows, tags, scores and technical footer. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAssessment } from '../src/ai/classify.js';
import { dedupeJobs } from '../src/dedupe.js';
import { escapeHtml } from '../src/lib/html.js';
import { excerpt, renderMail, subjectOf, type MailInput } from '../src/mail/render.js';
import { isSeen, updateSeen } from '../src/seen.js';
import type { ScoredJob, SourceReport } from '../src/types.js';
import {
  countOccurrences,
  countTags,
  EMPTY_STATS,
  makeAssessment,
  makeScoredJob,
} from './helpers.js';

const FILED = 'https://careers.filed.com/jobs/8225314-fullstack-developer-python-react';

function render(jobs: ScoredJob[], overrides: Partial<MailInput> = {}) {
  return renderMail({
    date: new Date(),
    jobs,
    sources: [],
    stats: EMPTY_STATS,
    ai: null,
    ...overrides,
  });
}

/** Forces a detailed block, for tests about rows rather than about classification. */
function inReview(job: ScoredJob): ScoredJob {
  return { ...job, block: 'review' };
}

test('the subject counts jobs, areas and very relevant jobs', () => {
  const jobs = [
    makeScoredJob({ description: 'TypeScript, React, Node.js.' }),
    makeScoredJob({
      id: 'ats:1',
      source: 'ats',
      area: 'bordeaux',
      location: 'Bordeaux',
      title: 'Développeur web',
    }),
    makeScoredJob({ id: 'jobtech:3', title: 'Systemutvecklare', description: '' }),
  ];
  assert.equal(subjectOf(jobs), '3 offres – 1 Bordeaux, 2 Stockholm – 1 très pertinente');
  assert.equal(subjectOf([]), '0 offres – 0 Bordeaux, 0 Stockholm – 0 très pertinentes');
});

test('three blocks, Bordeaux before Stockholm, a technical footer and escaped content', () => {
  const jobs = [
    makeScoredJob({
      title: 'Frontend <script>alert(1)</script> Developer',
      description: 'TypeScript, React, Node.js. Hybrid. Flytande svenska.',
      contractType: 'Tills vidare',
      salary: '45 000 kr',
    }),
    makeScoredJob({
      id: 'ats:1',
      source: 'ats',
      area: 'bordeaux',
      location: 'Bordeaux',
      company: 'Mirakl',
      title: 'Développeur full-stack',
      description: 'TypeScript, React, Node.js.',
    }),
    makeScoredJob({ id: 'jobtech:3', title: 'Systemutvecklare', description: 'Node.js' }),
    makeScoredJob({
      id: 'jobtech:4',
      title: 'Utvecklare',
      description: '',
      url: 'javascript:alert(1)',
    }),
  ];
  const sources: SourceReport[] = [
    { name: 'jobtech', warnings: [], status: 'ok', jobs: 205 },
    { name: 'ats', warnings: ['Knowit (teamtailor): HTTP 503'], status: 'ok', jobs: 18 },
    { name: 'jobtech-links', warnings: [], status: 'error', error: 'HTTP 500' },
    {
      name: 'france-travail',
      warnings: [],
      status: 'skipped',
      skip: { kind: 'pending-access', reason: 'scope not granted' },
    },
  ];
  const stats = { ...EMPTY_STATS, collected: 228, alreadySent: 12 };
  const mail = render(jobs, { date: new Date('2026-11-11T06:17:00Z'), sources, stats });
  const order = [
    'À voir en premier (2)',
    'Bordeaux (1)',
    'Mirakl',
    'Stockholm (1)',
    'À regarder (1)',
    'Limite (1)',
    'Détails techniques',
  ];
  const positions = order.map((marker) => mail.html.indexOf(marker));
  assert.ok(
    positions.every((position) => position >= 0),
    `missing: ${order.filter((_, i) => positions[i]! < 0).join(', ')}`,
  );
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
  );
  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /Frontend &lt;script&gt;/);
  assert.doesNotMatch(mail.html, /href="javascript:/);
  for (const tag of ['TypeScript', 'CDI', '45 000 kr', 'hybride', 'suédois requis']) {
    assert.ok(countTags(mail.html, tag) > 0, tag);
  }
  assert.match(mail.html, /Détail du score de base : TypeScript \(\+4\)/);
  assert.match(mail.html, /Score de base : \d+ · Score IA : non noté/);
  assert.match(mail.html, /jobtech : 205 offres/);
  assert.match(mail.html, /Knowit \(teamtailor\): HTTP 503/);
  assert.match(mail.html, /jobtech-links : EN ERREUR — HTTP 500/);
  assert.match(mail.html, /france-travail : en attente d&#39;accès — scope not granted/);
  assert.match(mail.html, /IA : non utilisée/);
  assert.match(mail.html, /Exécution du 11\/11\/2026 à 07:17 \(heure de Paris\)\./);
  assert.match(mail.html, /Offres déjà connues écartées : 12\./);
  assert.match(mail.text, /\[Bordeaux\] Développeur full-stack — Mirakl/);
});

test('the excerpt is cut on a word, and the AI summary takes priority over it', () => {
  assert.equal(excerpt('  un   deux\ntrois ', 50), 'un deux trois');
  const cut = excerpt('mot '.repeat(200), 100);
  assert.ok(cut.length <= 101 && cut.endsWith('…') && !cut.includes('  '));
  assert.equal(escapeHtml(`a<b>&"'`), 'a&lt;b&gt;&amp;&quot;&#39;');
  const ai = makeAssessment({
    model: 'gemini-test',
    summary: 'Résumé en français. Junior accepté.',
  });
  const job = applyAssessment(makeScoredJob({ description: 'TypeScript. Texte original.' }), ai);
  const report = {
    byModel: { 'gemini-test': 1 },
    keywordOnly: 0,
    forbidden: 0,
    requests: 1,
    notes: [],
  };
  const html = render([job], { ai: report }).html;
  assert.match(html, /Résumé en français\./);
  assert.doesNotMatch(html, /Texte original/);
  assert.match(html, /IA : gemini-test \(1 offres\) ; 1 requête\(s\)\./);
});

test('the borderline block takes one line per job while the other blocks stay detailed', () => {
  const detailed = makeScoredJob({
    id: 'jobtech:20',
    title: 'Frontend Engineer',
    company: 'Legora',
    description: 'TypeScript, React, Node.js. Texte détaillé.',
    contractType: 'Tills vidare – Heltid',
  });
  const borderline = makeScoredJob({
    id: 'jobtech:21',
    title: 'Systemutvecklare Sparx',
    company: 'Soros Consulting AB',
    location: 'Solna',
    description: 'Texte du bloc limite. Hybrid.',
    contractType: 'Tills vidare – Heltid',
  });
  assert.equal(detailed.block, 'top');
  assert.equal(borderline.block, 'borderline');
  const html = render([borderline, detailed]).html;
  const [detailedPart, borderlinePart] = html.split('Limite (1)') as [string, string];
  assert.match(detailedPart, /Texte détaillé/);
  assert.ok(detailedPart.includes('>CDI</span>') && detailedPart.includes('>Temps plein</span>'));
  assert.match(detailedPart, /Score de base : 15 · Score IA : non noté/);
  assert.match(detailedPart, /Détail du score de base : TypeScript/);
  const row = borderlinePart.slice(
    borderlinePart.indexOf('Systemutvecklare Sparx') - 200,
    borderlinePart.indexOf('Détails techniques'),
  );
  assert.match(
    row,
    /<a href="https:\/\/arbetsformedlingen\.se\/platsbanken\/annonser\/jobtech-21"[^>]*>Systemutvecklare Sparx<\/a>/,
  );
  assert.match(row, /Soros Consulting AB · Solna/);
  assert.match(row, /Score de base : 3 · Score IA : non noté/);
  assert.doesNotMatch(row, /Texte du bloc limite|CDI|hybride|Developer title \(\+2\)/);
  assert.equal(countOccurrences(row, '<tr>'), 1, 'a single table row');
});

/** seen.json keeps both ids: the version left aside does not come back the next day. */
test('a job published under several titles mentions the others, and only distinct ones', () => {
  const stack = 'TypeScript, React. ';
  const regular = makeScoredJob({
    id: 'jobtech:31716477',
    title: 'Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: FILED,
    description: stack,
  });
  const senior = makeScoredJob({
    id: 'jobtech:31716456',
    title: 'Senior Fullstack-utvecklare till Filed',
    company: 'Filed AB',
    url: FILED,
    description: stack + 'x'.repeat(500),
  });
  const [kept] = dedupeJobs([regular, senior], (job) => job.score).jobs;
  assert.match(
    render([kept!]).html,
    /Fullstack-utvecklare till Filed<\/a>\s*<div[^>]*>aussi publiée sous : Senior Fullstack-utvecklare till Filed<\/div>/,
  );
  assert.equal(isSeen(updateSeen({}, [kept!], new Date()), senior), true);
  const twin = makeScoredJob({
    id: 'jobtech:2',
    title: 'Systemutvecklare (m/f/d)',
    company: 'Deploja AB',
    description: 'React.',
  });
  const [merged] = dedupeJobs([makeScoredJob({ title: 'Systemutvecklare' }), twin]).jobs;
  assert.doesNotMatch(render([merged!]).html, /aussi publiée sous/);
});

test('the keyword score and the AI rating are always shown together, in every block', () => {
  const rated = applyAssessment(
    makeScoredJob({ id: 'jobtech:1' }),
    makeAssessment({ relevance: 6, seniority: 'unspecified' }),
  );
  const unrated = makeScoredJob({ id: 'jobtech:2' });
  const jobs: ScoredJob[] = [
    inReview(rated),
    inReview(unrated),
    { ...rated, id: 'jobtech:3', block: 'borderline' },
    { ...unrated, id: 'jobtech:4', block: 'borderline' },
  ];
  const html = render(jobs).html;
  assert.equal(countOccurrences(html, `Score de base : ${rated.score} · Score IA : 6/10`), 2);
  assert.equal(countOccurrences(html, `Score de base : ${unrated.score} · Score IA : non noté`), 2);
  const detailed = html.slice(html.indexOf(`Score de base : ${rated.score} · Score IA : 6/10`));
  const summaryAt = detailed.indexOf('Builds web interfaces');
  assert.ok(
    summaryAt > 0 && summaryAt < detailed.indexOf('Détail du score de base'),
    'scores sit above the summary',
  );
});

/** Academic Work: keywords saw fluent Swedish while the AI answered "unspecified". */
test('keyword warnings stay visible when the AI misses them, and are never repeated', () => {
  const vague = makeAssessment({
    relevance: 6,
    seniority: 'unspecified',
    language: 'unspecified',
    employerType: 'unspecified',
    workMode: 'unspecified',
    stack: ['React'],
  });
  const swedish = makeScoredJob({
    title: 'Senior Frontendutvecklare',
    description: 'React. Flytande svenska krävs. 100 % remote.',
  });
  const tagsOf = (ai: typeof vague) => render([inReview(applyAssessment(swedish, ai))]).html;
  let html = tagsOf(vague);
  for (const tag of ['suédois requis', 'senior', 'télétravail complet', 'React']) {
    assert.equal(countTags(html, tag), 1, tag);
  }
  html = tagsOf({ ...vague, language: 'english_ok', workMode: 'hybrid' });
  for (const tag of ['anglais suffisant', 'suédois requis', 'hybride', 'télétravail complet']) {
    assert.equal(countTags(html, tag), 1, tag);
  }
  html = tagsOf({
    ...vague,
    seniority: 'senior',
    language: 'swedish_required',
    workMode: 'full_remote',
  });
  for (const tag of ['suédois requis', 'senior', 'télétravail complet']) {
    assert.equal(countTags(html, tag), 1, tag);
  }
  html = render([inReview(applyAssessment(makeScoredJob(), vague))]).html;
  for (const tag of ['suédois requis', 'senior', 'télétravail complet']) {
    assert.equal(countTags(html, tag), 0, tag);
  }
});

test('a capped job shows its original rating, in detailed and compact rows', () => {
  const capped = applyAssessment(
    makeScoredJob(),
    makeAssessment({ relevance: 9, language: 'swedish_required' }),
  );
  assert.equal(capped.block, 'borderline');
  const html = render([capped, inReview({ ...capped, id: 'jobtech:2' })]).html;
  assert.equal(countOccurrences(html, 'Score IA : 4/10 (9 avant plafond : suédois requis)'), 2);
  const years = applyAssessment(
    makeScoredJob(),
    makeAssessment({ relevance: 7, seniority: 'senior', yearsRequired: 5 }),
  );
  assert.match(render([years]).html, /Score IA : 4\/10 \(7 avant plafond : senior, 5 ans exigés\)/);
  const excluded = applyAssessment(
    makeScoredJob({ title: 'Senior Frontendutvecklare' }),
    makeAssessment({ relevance: 9 }),
  );
  assert.match(render([excluded]).html, /Score IA : 9\/10 \(hors premier bloc : senior\)/);
});

test('the level quote is shown under the summary, and an unproven level shows no junior tag', () => {
  const description = (n: number) =>
    `TypeScript och React. Vi söker en junior utvecklare. Annons nummer ${n}.`;
  const proven = makeAssessment({
    seniorityEvidence: 'vi söker en JUNIOR utvecklare',
    summary:
      'Développe les interfaces web du produit en React. Poste ouvert aux juniors, anglais suffisant, CDI.',
  });
  const invented = makeAssessment({
    seniority: 'unspecified',
    unprovenSeniority: 'junior_ok',
    summary: 'Développe des interfaces React pour le produit.',
  });
  const missing = makeAssessment({
    seniority: 'unspecified',
    unprovenSeniority: 'junior_ok',
    summary: null,
  });
  const jobs = [proven, invented, missing].map((ai, i) =>
    inReview(
      applyAssessment(
        makeScoredJob({ id: `jobtech:${i + 1}`, description: description(i + 1) }),
        ai,
      ),
    ),
  );
  const html = render(jobs).html;
  assert.match(
    html,
    /CDI\.<\/div><div[^>]*font-size:12px[^>]*>Niveau, d'après l'annonce : «&nbsp;vi söker en JUNIOR utvecklare&nbsp;»<\/div>/,
  );
  assert.equal(countOccurrences(html, "Niveau, d'après l'annonce"), 1);
  assert.equal(countTags(html, 'junior accepté'), 1);
  assert.match(
    html,
    /font-style:italic">TypeScript och React\. Vi söker en junior utvecklare\. Annons nummer 3\./,
    'excerpt when no summary is left',
  );
});

test('Stockholm jobs show the translated title with the original below, Bordeaux jobs keep theirs', () => {
  const stockholm = applyAssessment(
    makeScoredJob({ title: 'Fullstack-utvecklare till Filed' }),
    makeAssessment({
      translatedTitle: 'Full-stack developer at Filed',
      summary: 'Builds tax workflows in TypeScript and React. Permanent role.',
    }),
  );
  const bordeaux = applyAssessment(
    makeScoredJob({
      id: 'ats:2',
      source: 'ats',
      area: 'bordeaux',
      location: 'Bordeaux',
      title: 'Développeur React (H/F)',
      description: 'TypeScript et React.',
    }),
    makeAssessment({ summary: 'Développe des interfaces React. Poste en CDI à Bordeaux.' }),
  );
  const html = render([inReview(stockholm), inReview(bordeaux)]).html;
  assert.match(html, />Full-stack developer at Filed<\/a>/);
  assert.match(html, /intitulé d'origine : Fullstack-utvecklare till Filed/);
  assert.match(html, /Builds tax workflows in TypeScript and React\./);
  assert.match(html, />Développeur React \(H\/F\)<\/a>/);
});

test('jobs dropped by the AI are counted in the footer and never shown', () => {
  const kept = [
    applyAssessment(makeScoredJob({ id: 'jobtech:1' }), makeAssessment({ relevance: 6 })),
  ];
  const mail = render(kept, { stats: { ...EMPTY_STATS, aiDropped: 2 } });
  assert.match(mail.html, /2 offres écartées par l&#39;IA \(note inférieure à 3\)\./);
  assert.match(mail.html, /Seuils de l&#39;IA \(note sur 10\) : à voir en premier ≥ 8/);
  assert.match(mail.subject, /^1 offre –/);
  assert.doesNotMatch(render(kept).html, /écartées? par l/);
});

test('without an API key, the footer says so and every job is marked as not rated', () => {
  const report = {
    byModel: {},
    keywordOnly: 2,
    forbidden: 1,
    requests: 0,
    notes: ['GEMINI_API_KEY missing: no call made'],
  };
  const html = render([makeScoredJob({ id: 'jobtech:1' }), makeScoredJob({ id: 'jobtech:2' })], {
    ai: report,
  }).html;
  assert.match(
    html,
    /IA : repli sur les mots-clés \(2 offres, dont 1 interdites à l&#39;IA par leur source\) ; 0 requête\(s\)\./,
  );
  assert.match(html, /<div style="padding-left:14px">GEMINI_API_KEY missing: no call made<\/div>/);
  assert.doesNotMatch(html, /Score IA : \d+\/10/);
});
