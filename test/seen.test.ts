/** History of jobs already sent (data/seen.json): hashes and days only. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeSeenKeys, isSeen, loadSeen, saveSeen, updateSeen } from '../src/seen.js';
import { makeJob } from './helpers.js';

const TODAY = new Date('2026-11-11T06:00:00Z');

test('seen.json only holds hashes and days, and reads back identically', async () => {
  const seen = updateSeen({}, [makeJob({ alsoKnownAs: ['ats:lever:deploja:7'] })], TODAY);
  assert.equal(Object.keys(seen).length, 3, 'two ids and one content hash');
  for (const [key, day] of Object.entries(seen)) {
    assert.match(key, /^[0-9a-f]{24}$/);
    assert.equal(day, '2026-11-11');
  }
  const path = join(await mkdtemp(join(tmpdir(), 'job-watch-')), 'seen.json');
  await saveSeen(seen, path);
  assert.doesNotMatch(await readFile(path, 'utf8'), /deploja|frontend|jobtech|stockholm/i);
  assert.deepEqual(await loadSeen(path), seen);
  assert.deepEqual(await loadSeen(join(tmpdir(), 'job-watch-missing.json')), {});
});

test('a job sent is recognized by id, by alias, or when republished under another id', () => {
  const seen = updateSeen({}, [makeJob({ alsoKnownAs: ['ats:lever:deploja:7'] })], TODAY);
  assert.equal(isSeen(seen, makeJob()), true);
  assert.equal(
    isSeen(seen, makeJob({ id: 'ats:lever:deploja:7', source: 'ats', title: 'Changed title' })),
    true,
  );
  assert.equal(isSeen(seen, makeJob({ id: 'jobtech:999' })), true, 'same company, title and city');
  assert.equal(isSeen(seen, makeJob({ id: 'jobtech:999', title: 'Backendutvecklare' })), false);
});

test('entries older than 90 days are purged and the first day never moves', () => {
  const [idKey] = computeSeenKeys(makeJob());
  const seen = updateSeen(
    { [idKey!]: '2026-10-01', old: '2026-08-12', limit: '2026-08-13' },
    [makeJob()],
    TODAY,
  );
  assert.equal(seen[idKey!], '2026-10-01');
  assert.equal('old' in seen, false, '91 days: purged');
  assert.equal(seen.limit, '2026-08-13', '90 days: kept');
});

test('for France Travail, only the hash of the id is kept', () => {
  const ft = makeJob({
    id: 'france-travail:123ABC',
    source: 'france-travail',
    sourceId: '123ABC',
    llmAllowed: false,
  });
  assert.equal(computeSeenKeys(ft).length, 1);
  assert.equal(computeSeenKeys(makeJob()).length, 2);
  const seen = updateSeen({}, [ft], TODAY);
  assert.equal(
    isSeen(seen, { ...ft, id: 'france-travail:OTHER' }),
    false,
    'no content hash recorded',
  );
});

test('an unreadable history stops the run instead of resending 90 days of jobs', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'job-watch-')), 'seen.json');
  await writeFile(path, '["not", "an", "object"]');
  await assert.rejects(loadSeen(path), /unexpected format/);
});
