/** Command-line options. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCliOptions } from '../src/cli.js';

test('without options, a run sends the mail and looks back the default number of days', () => {
  assert.deepEqual(parseCliOptions([], 3), {
    dryRun: false,
    sendTest: false,
    ignoreSeen: false,
    lookbackDays: 3,
  });
});

test('options can be combined, except dry run and test sending', () => {
  assert.deepEqual(parseCliOptions(['--dry-run', '--ignore-seen', '--lookback-days=31'], 3), {
    dryRun: true,
    sendTest: false,
    ignoreSeen: true,
    lookbackDays: 31,
  });
  assert.equal(parseCliOptions(['--send-test'], 3).sendTest, true);
  assert.throws(() => parseCliOptions(['--dry-run', '--send-test'], 3), /cannot be combined/);
});

test('the look-back is an integer from 1 to 365', () => {
  assert.equal(parseCliOptions(['--lookback-days=365'], 3).lookbackDays, 365);
  for (const value of ['0', '366', 'abc', '1.5', '']) {
    assert.throws(() => parseCliOptions([`--lookback-days=${value}`], 3), /from 1 to 365/, value);
  }
});

test('an unknown option stops the run instead of being ignored', () => {
  for (const arg of ['--dryrun', 'toString', '--lookback-days']) {
    assert.throws(() => parseCliOptions([arg], 3), /Unknown option/, arg);
  }
});
