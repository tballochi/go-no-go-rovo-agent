/**
 * End-user release notes (notes.buildEndUserNotes): what users see, and what the PO gets back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeIssue } from '../src/normalize.js';
import { buildEndUserNotes } from '../src/notes.js';
import { isEndUserAudience } from '../src/index.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/orb-raw.json', import.meta.url)));
const spIds = raw.storyPointFields.map((f) => f.id);
const load = (version) => raw.search[version].issues.map((i) => normalizeIssue(i, spIds));

test('2.4.0: no Jira key in the notes, nothing unshipped, breaking changes handed back to the PO', () => {
  const n = buildEndUserNotes('2.4.0', load('2.4.0'));
  assert.equal(/ORB-\d+/.test(n.markdown), false);
  assert.ok(n.markdown.startsWith("# What's new in 2.4.0"));
  assert.deepEqual(n.sections.map((s) => s.title), ['New', 'Improved', 'Fixed']);
  const reasons = Object.fromEntries(n.leftOut.map((l) => [l.key, l.reason]));
  assert.match(reasons['ORB-1'], /not shipped/);
  assert.match(reasons['ORB-2'], /not shipped/);
  assert.match(reasons['ORB-5'], /not shipped/);
  assert.match(reasons['ORB-3'], /breaking change/);
  assert.match(reasons['ORB-4'], /breaking change/);
  // Every issue is either included or left out with a reason: nothing silently dropped.
  assert.equal(n.included.length + n.leftOut.length, 15);
  assert.ok(n.sections.find((s) => s.title === 'Fixed').items.includes('Receipt email shows the wrong currency symbol for CHF'));
});

test('labels: internal is left out, release-note is always kept', () => {
  const issues = load('2.5.0').map((i) => {
    if (i.key === 'ORB-21') return { ...i, labels: ['internal'] };
    if (i.key === 'ORB-18') return { ...i, labels: [...i.labels, 'release-note'] };
    return i;
  });
  const n = buildEndUserNotes('2.5.0', issues);
  assert.ok(n.leftOut.some((l) => l.key === 'ORB-21' && l.reason === 'labelled internal'));
  assert.ok(n.included.includes('ORB-18'));
  assert.equal(n.included.length + n.leftOut.length, 10);
});

test('same notes whatever the order of the issues', () => {
  const issues = load('2.5.0');
  assert.deepEqual(buildEndUserNotes('2.5.0', [...issues].reverse()), buildEndUserNotes('2.5.0', issues));
});

test('audience detection', () => {
  for (const t of ['end users', 'End-users', 'customers', 'our users', "what's new", 'app store']) assert.equal(isEndUserAudience(t), true, t);
  for (const t of ['', undefined, 'stakeholders', 'management']) assert.equal(isEndUserAudience(t), false, String(t));
});
