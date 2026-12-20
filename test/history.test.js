/**
 * Memory between decisions (src/history.js): snapshots, limits and the comparison.
 * Uses the same raw Jira fixture as release.test.js.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeIssue } from '../src/normalize.js';
import { assessReadiness } from '../src/scoring.js';
import { cloneDefault } from '../src/config.js';
import {
  buildSnapshot, appendSnapshot, snapshotsFor, compareWithSnapshot, normalizeHistory, timeline,
  MAX_SNAPSHOTS_PER_VERSION, MAX_VERSIONS, MAX_PROPERTY_CHARS,
} from '../src/history.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/orb-raw.json', import.meta.url)));
const spIds = raw.storyPointFields.map((f) => f.id);
const load = (version) => raw.search[version].issues.map((i) => normalizeIssue(i, spIds));
const V = { id: '10001', name: '2.4.0' };
const at = (s) => new Date(`2026-12-18T${s}Z`);

const snap = (issues, time = '10:00:00', cfg = cloneDefault(), rulesSource = 'default') =>
  buildSnapshot({ assessment: assessReadiness(issues, cfg), issues, rulesSource, at: at(time), event: 'record', pageUrl: 'https://x/p/1' });

test('a snapshot keeps only keys, rule ids and numbers', () => {
  const s = snap(load('2.4.0'));
  assert.equal(s.verdict, 'NO-GO');
  assert.equal(s.score, 20);
  assert.equal(s.threshold, 80);
  assert.ok(s.findings.every((f) => /^[A-Z]+-\d+\|[A-Z_]+$/.test(f)));
  assert.ok(s.issues.every((k) => /^[A-Z]+-\d+$/.test(k)));
  assert.equal(JSON.stringify(s).includes('summary'), false);
});

test('nothing changed: the comparison says so', () => {
  const issues = load('2.4.0');
  const c = compareWithSnapshot(snap(issues), assessReadiness(issues), issues, 'default');
  assert.equal(c.unchanged, true);
  assert.equal(c.delta, 0);
  assert.deepEqual(c.newRisks, []);
  assert.deepEqual(c.clearedRisks, []);
  assert.equal(c.since, '2026-12-18 10:00 UTC');
});

test('descoping and fixing are told apart, and the delta is exact', () => {
  const before = load('2.4.0');
  const s = snap(before);
  // ORB-2 and ORB-5 leave the version; ORB-1 is fixed (Done).
  const after = before.filter((i) => !['ORB-2', 'ORB-5'].includes(i.key))
    .map((i) => (i.key === 'ORB-1' ? { ...i, statusCategory: 'done', status: 'Done' } : i));
  const a = assessReadiness(after);
  const c = compareWithSnapshot(s, a, after, 'default');
  assert.equal(c.delta, a.score - 20);
  assert.deepEqual(c.issuesRemoved, ['ORB-2', 'ORB-5']);
  const how = Object.fromEntries(c.clearedRisks.map((r) => [`${r.key}|${r.rule}`, r.how]));
  assert.equal(how['ORB-1|CRITICAL_BUG_OPEN'], 'fixed in Jira');
  assert.equal(how['ORB-2|CRITICAL_BUG_OPEN'], 'issue no longer in the version');
  assert.equal(c.unchanged, false);
});

test('a new risk appears with its key and detail', () => {
  const before = load('2.4.0');
  const s = snap(before);
  const after = before.map((i) => (i.key === 'ORB-4' ? { ...i, description: '' } : i));
  const c = compareWithSnapshot(s, assessReadiness(after), after, 'default');
  assert.ok(c.newRisks.some((r) => r.key === 'ORB-4' && r.rule === 'MISSING_DESCRIPTION'));
});

test('a change of team rules between two decisions is reported', () => {
  const issues = load('2.4.0');
  const s = snap(issues);
  const cfg = { ...cloneDefault(), goThreshold: 90 };
  const c = compareWithSnapshot(s, assessReadiness(issues, cfg), issues, 'project');
  assert.deepEqual(c.rulesChanged, ['GO threshold 80 -> 90', 'rules default -> team']);
});

test('limits: snapshots per version, number of versions, and size', () => {
  let h;
  for (let n = 0; n < MAX_SNAPSHOTS_PER_VERSION + 3; n += 1) h = appendSnapshot(h, V, snap(load('2.4.0'), `10:${String(n).padStart(2, '0')}:00`));
  const list = snapshotsFor(h, V.id);
  assert.equal(list.length, MAX_SNAPSHOTS_PER_VERSION);
  assert.equal(list[list.length - 1].at, at(`10:${String(MAX_SNAPSHOTS_PER_VERSION + 2).padStart(2, '0')}:00`).toISOString());

  for (let v = 0; v < MAX_VERSIONS + 5; v += 1) {
    for (let n = 0; n < MAX_SNAPSHOTS_PER_VERSION; n += 1) {
      h = appendSnapshot(h, { id: `2${v}`, name: `v${v}` }, snap(load('2.4.0'), `1${v % 10}:${String(n).padStart(2, '0')}:00`));
    }
  }
  assert.ok(Object.keys(h.versions).length <= MAX_VERSIONS);
  assert.ok(JSON.stringify(h).length <= MAX_PROPERTY_CHARS);
});

test('a damaged stored value never breaks the gate', () => {
  assert.deepEqual(normalizeHistory(undefined), { versions: {} });
  assert.deepEqual(normalizeHistory('oops'), { versions: {} });
  assert.deepEqual(snapshotsFor({ versions: { 1: { snapshots: [{ at: 1 }] } } }, '1'), []);
  const h = appendSnapshot({ versions: 'broken' }, V, snap(load('2.4.0')));
  assert.equal(snapshotsFor(h, V.id).length, 1);
  assert.deepEqual(timeline(snapshotsFor(h, V.id))[0], { at: '2026-12-18 10:00 UTC', event: 'record', verdict: 'NO-GO', score: 20, risks: snapshotsFor(h, V.id)[0].findings.length, pageUrl: 'https://x/p/1' });
});
