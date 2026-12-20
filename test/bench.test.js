// Runs the synthetic benchmark on a smaller sample (see bench/benchmark.js).
// It fails if any planted risk is missed, any trap is flagged, the order of
// issues changes the result, or the release guard lets a NO-GO version through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('synthetic benchmark: no miss, no false alarm, deterministic, guard holds', () => {
  const out = execFileSync(process.execPath, ['bench/benchmark.js'], {
    env: { ...process.env, VERSIONS: '60', SEED: '7' },
    encoding: 'utf8',
  });
  const r = JSON.parse(out);
  assert.deepEqual(r.firstMisses, []);
  assert.deepEqual(r.firstFalseAlarms, []);
  assert.equal(r.deterministicUnderReordering, '60/60');
  assert.equal(r.releaseGuardViolations, '0/60');
  assert.equal(r.scoreMatchesGroundTruth, '60/60');
  assert.equal(r.teamRulesScoreMatches, '60/60');
  assert.equal(r.teamRulesBlockerLeaks, '0/60');
});
