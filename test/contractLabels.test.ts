/** Contract labels shown in the mail, from real JobTech and ATS labels. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { truncateWords } from '../src/lib/text.js';
import { formatContractLabels } from '../src/mail/contract.js';

test('contract labels are normalized in French and never cut in the middle of a word', () => {
  assert.deepEqual(
    formatContractLabels(
      'Tillsvidareanställning (inkl. eventuell provanställning) – Tills vidare – Heltid',
    ),
    ['CDI', 'Temps plein'],
  );
  assert.deepEqual(formatContractLabels('Vanlig anställning – Tills vidare – Heltid'), [
    'CDI',
    'Temps plein',
  ]);
  assert.deepEqual(formatContractLabels('Permanent'), ['CDI']);
  assert.deepEqual(formatContractLabels('Visstidsanställning'), ['CDD']);
  assert.deepEqual(
    formatContractLabels('Tidsbegränsad anställning – 6 månader – upp till 12 månader – Heltid'),
    ['CDD 6 mois à 12 mois', 'Temps plein'],
  );
  assert.deepEqual(
    formatContractLabels('Tidsbegränsad anställning – 12 månader – upp till 2 år – Heltid'),
    ['CDD 12 mois à 2 ans', 'Temps plein'],
  );
  for (const fullTime of ['FullTime', 'FULL_TIME', 'Full-time', 'Heltid']) {
    assert.deepEqual(formatContractLabels(fullTime), ['Temps plein'], fullTime);
  }
  assert.deepEqual(formatContractLabels(null), []);
  assert.deepEqual(
    formatContractLabels('Anställningsform enligt överenskommelse med arbetsgivaren'),
    ['Anställningsform enligt överenskommelse…'],
    'an unknown label is kept, shortened on a whole word',
  );
});

/** "Vanlig anställning – 6 månader eller längre": 42 jobs on 2026-11-11, often a trial period. */
test('only "tills vidare" gives CDI and a bare duration is not a CDD', () => {
  assert.deepEqual(formatContractLabels('Vanlig anställning – 6 månader eller längre – Heltid'), [
    '6 mois ou plus',
    'Temps plein',
  ]);
  assert.deepEqual(formatContractLabels('Vanlig anställning – 6 månader eller längre – Deltid'), [
    '6 mois ou plus',
    'Temps partiel',
  ]);
  assert.deepEqual(
    formatContractLabels('Vanlig anställning – 12 månader – upp till 2 år – Heltid'),
    ['12 mois à 2 ans', 'Temps plein'],
  );
  assert.deepEqual(
    formatContractLabels('Vanlig anställning – 11 dagar – upp till 3 månader – Heltid'),
    ['11 jours à 3 mois', 'Temps plein'],
  );
  assert.deepEqual(
    formatContractLabels('Sommarjobb / feriejobb – 6 månader eller längre – Heltid'),
    ['6 mois ou plus', 'Temps plein', "Job d'été"],
  );
  assert.deepEqual(
    formatContractLabels('Vanlig anställning – Tills vidare – Heltid'),
    ['CDI', 'Temps plein'],
    '"tills vidare" wins over any duration',
  );
  for (const explicit of ['Visstidsanställning', 'Vikariat', 'Fixed-term', 'Temporary']) {
    assert.deepEqual(formatContractLabels(explicit), ['CDD'], explicit);
  }
  assert.deepEqual(formatContractLabels('Visstidsanställning – 6 månader eller längre'), [
    'CDD 6 mois ou plus',
  ]);
  assert.deepEqual(
    formatContractLabels('Contract'),
    ['Contract'],
    '"Contract" alone is ambiguous: kept as is',
  );
});

test('text is shortened on a word boundary, a single long word is kept whole', () => {
  assert.equal(
    truncateWords('Tillsvidareanställning (inkl. eventuell provanställning)', 40),
    'Tillsvidareanställning (inkl. eventuell…',
  );
  assert.equal(truncateWords('Anticonstitutionnellement long', 10), 'Anticonstitutionnellement…');
  assert.equal(truncateWords('short', 10), 'short');
});
