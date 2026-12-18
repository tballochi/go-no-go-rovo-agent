/**
 * Unit tests for the deterministic gate, run with `npm test` (node:test, no deps).
 *
 * The fixture test/fixtures/orb-raw.json is the raw /rest/api/3/search/jql
 * response captured from the fictional demo project, so the tests exercise the
 * exact JSON shape Jira returns (ADF descriptions, status categories, two
 * story point custom fields).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeIssue, adfToText } from '../src/normalize.js';
import { assessReadiness, findRisks, RULES, GO_THRESHOLD } from '../src/scoring.js';
import { buildReleaseNotes } from '../src/notes.js';
import { matchVersion } from '../src/versions.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/orb-raw.json', import.meta.url)));
const truth = JSON.parse(readFileSync(new URL('./fixtures/ground-truth.json', import.meta.url)));
const spIds = raw.storyPointFields.map((f) => f.id);
const load = (version) => raw.search[version].issues.map((i) => normalizeIssue(i, spIds));

// --- the measured claim: recall and precision on the planted dataset ----------

test('2.4.0: finds every planted risk (recall 8/8) and nothing else (precision 8/8)', () => {
  const found = findRisks(load('2.4.0')).map((f) => `${f.key}:${f.rule}`).sort();
  const expected = truth['2.4.0'].map((t) => `${t.key}:${t.rule}`).sort();
  assert.deepEqual(found, expected);
});

test('2.4.0: NO-GO with score 20 (3 blockers, 1 major, 4 minor)', () => {
  const a = assessReadiness(load('2.4.0'));
  assert.equal(a.verdict, 'NO-GO');
  assert.deepEqual(a.counts, { blocker: 3, major: 1, minor: 4 });
  assert.equal(a.score, 100 - 3 * 20 - 8 - 4 * 3);
  assert.equal(a.stats.issues, 15);
});

test('2.5.0 (green): GO with score 100 and no finding', () => {
  const a = assessReadiness(load('2.5.0'));
  assert.equal(a.verdict, 'GO');
  assert.equal(a.score, 100);
  assert.equal(a.findings.length, 0);
});

test('fixing a blocker in Jira moves the score: closing ORB-1 gives +20', () => {
  const issues = load('2.4.0').map((i) => (i.key === 'ORB-1' ? { ...i, statusCategory: 'done', status: 'Terminé(e)' } : i));
  const a = assessReadiness(issues);
  assert.equal(a.score, 40);
  assert.equal(a.counts.blocker, 2);
  assert.equal(a.verdict, 'NO-GO');
});

test('adding a Migration section documents a breaking change', () => {
  const issues = load('2.4.0').map((i) =>
    i.key === 'ORB-3' ? { ...i, description: `${i.description}\nMigration: call the v2 endpoint.` } : i);
  assert.ok(!findRisks(issues).some((f) => f.key === 'ORB-3'));
});

test('every finding cites a Jira key and a known rule', () => {
  for (const f of findRisks(load('2.4.0'))) {
    assert.match(f.key, /^[A-Z][A-Z0-9]+-\d+$/);
    assert.ok(RULES[f.rule]);
  }
});

test('determinism: same input, same output, whatever the issue order', () => {
  const issues = load('2.4.0');
  const a = assessReadiness(issues);
  const b = assessReadiness([...issues].reverse());
  assert.deepEqual(a, b);
});

// --- edge cases -----------------------------------------------------------------

test('empty version is NO-GO, never a silent GO', () => {
  const a = assessReadiness([]);
  assert.equal(a.verdict, 'NO-GO');
  assert.equal(a.score, 100);
  assert.match(a.reasons[0], /No issues/);
});

test('no blocker but score under threshold is still NO-GO', () => {
  const base = load('2.5.0')[0];
  const issues = Array.from({ length: 3 }, (_, n) => ({ ...base, key: `X-${n}`, statusCategory: 'indeterminate' }));
  const a = assessReadiness(issues);
  assert.equal(a.counts.blocker, 0);
  assert.ok(a.score < GO_THRESHOLD);
  assert.equal(a.verdict, 'NO-GO');
});

test('adfToText flattens paragraphs and tolerates null', () => {
  assert.equal(adfToText(null), '');
  const doc = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] };
  assert.equal(adfToText(doc).trim(), 'a\nb');
});

// --- release notes ----------------------------------------------------------------

test('notes: only shipped issues, grouped by theme, breaking changes first, keys kept', () => {
  const notes = buildReleaseNotes('2.4.0', load('2.4.0'));
  const md = notes.markdown;
  assert.ok(md.indexOf('## Breaking changes') < md.indexOf('## Authentication'));
  assert.match(md, /Migration notes missing in Jira.*\n?/); // ORB-3 is undocumented
  assert.match(md, /Migration: existing preferences are converted/); // ORB-4 is documented
  assert.deepEqual(notes.excluded.sort(), ['ORB-1', 'ORB-2', 'ORB-5']);
  assert.ok(!/\(ORB-5\)/.test(md.split('## Not shipped')[0]), 'unfinished work is not announced as shipped');
  for (const key of ['ORB-10', 'ORB-13', 'ORB-15']) assert.ok(md.includes(key));
});

test('notes: deterministic output', () => {
  assert.equal(buildReleaseNotes('2.5.0', load('2.5.0')).markdown, buildReleaseNotes('2.5.0', load('2.5.0').reverse()).markdown);
});

// --- version matching -------------------------------------------------------------

test('matchVersion: "2.4", "v2.4.0" and "2.4.0" resolve; "2.40" does not match "2.4"', () => {
  const versions = [{ name: '2.4.0' }, { name: '2.5.0' }, { name: '2.40' }];
  assert.equal(matchVersion(versions, '2.4').version.name, '2.4.0');
  assert.equal(matchVersion(versions, 'v2.4.0').version.name, '2.4.0');
  assert.equal(matchVersion(versions, '2.40').version.name, '2.40');
  assert.equal(matchVersion(versions, '9.9').version, null);
});
