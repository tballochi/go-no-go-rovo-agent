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

// --- explainability and descoping -------------------------------------------------

import { explainScore, simulateDescope } from '../src/scoring.js';

test('formula shows the arithmetic and adds up to the score', () => {
  const a = assessReadiness(load('2.4.0'));
  assert.equal(a.formula,
    '100 - 2x20 (Critical bug still open) - 1x20 (Breaking change without migration notes) - 1x8 (Issue not done) - 2x3 (Missing description) - 2x3 (Not estimated) = 20');
  assert.equal(100 - a.breakdown.reduce((s, l) => s + l.pointsLost, 0), a.score);
  assert.deepEqual(a.breakdown[0].keys, ['ORB-1', 'ORB-2']);
});

test('formula of a clean release is "100 = 100"', () => {
  assert.equal(assessReadiness(load('2.5.0')).formula, '100 = 100');
});

test('formula notes when the score is floored at 0', () => {
  const findings = Array.from({ length: 6 }, (_, n) => ({ rule: 'CRITICAL_BUG_OPEN', key: `X-${n}` }));
  assert.match(explainScore(findings, 0).formula, /= 0 \(floored at 0\)$/);
});

test('descoping ORB-2 and ORB-5 is simulated with the same rules', () => {
  const s = simulateDescope(load('2.4.0'), ['orb-2', 'ORB-5', 'ORB-99']);
  assert.deepEqual(s.excluded, ['ORB-2', 'ORB-5']);
  assert.deepEqual(s.notInRelease, ['ORB-99']);
  assert.equal(s.baseline.score, 20);
  assert.equal(s.simulated.score, 48); // 20 + 20 (ORB-2 blocker) + 8 (ORB-5 unfinished)
  assert.equal(s.delta, 28);
  assert.equal(s.simulated.verdict, 'NO-GO'); // ORB-1 and ORB-3 still block
});

// --- decision record (Confluence storage format) -----------------------------------

import { buildDecisionRecord, esc, recordTitle } from '../src/record.js';

const record = (version) => {
  const issues = load(version);
  return buildDecisionRecord({
    project: { key: 'ORB', name: 'Orbit Mobile (fictional demo data)' },
    version: { name: version },
    assessment: assessReadiness(issues),
    notes: buildReleaseNotes(version, issues),
    issueUrls: Object.fromEntries(issues.map((i) => [i.key, i.url])),
    generatedAt: new Date('2026-12-18T10:42:05Z'),
  });
};

test('record: title carries verdict, score and a timestamp', () => {
  assert.equal(record('2.4.0').title, 'Go/No-Go ORB 2.4.0: NO-GO (20/100), 2026-12-18 10:42:05 UTC');
});

test('record: red lozenge, formula, every finding linked to its Jira issue', () => {
  const { storage } = record('2.4.0');
  assert.match(storage, /<ac:parameter ac:name="colour">Red<\/ac:parameter><ac:parameter ac:name="title">NO-GO/);
  assert.ok(storage.includes('100 - 2x20 (Critical bug still open)'));
  for (const t of truth['2.4.0']) assert.ok(storage.includes(`<a href="https://example.atlassian.net/browse/${t.key}">${t.key}</a>`), t.key);
});

test('record: green release has a green GO lozenge and no risk table', () => {
  const { storage } = record('2.5.0');
  assert.match(storage, /colour">Green<\/ac:parameter><ac:parameter ac:name="title">GO</);
  assert.ok(!storage.includes('<th>Severity</th>'));
});

test('record: Jira text is escaped so the page cannot break', () => {
  assert.equal(esc(`a < b & "c" 'd' >`), 'a &lt; b &amp; &quot;c&quot; &#39;d&#39; &gt;');
  const issues = load('2.5.0').map((i) => (i.key === 'ORB-16' ? { ...i, summary: '<script>x</script> & co' } : i));
  const { storage } = buildDecisionRecord({
    project: { key: 'ORB', name: 'P' }, version: { name: '2.5.0' }, assessment: assessReadiness(issues),
    notes: buildReleaseNotes('2.5.0', issues), issueUrls: {}, generatedAt: new Date(0),
  });
  assert.ok(!storage.includes('<script>'));
  assert.ok(storage.includes('&lt;script&gt;x&lt;/script&gt; &amp; co'));
});

test('record: storage is well-formed XML (balanced tags)', () => {
  const { storage } = record('2.4.0');
  const stack = [];
  for (const m of storage.matchAll(/<(\/?)([a-z0-9:-]+)[^>]*?(\/?)>/gi)) {
    const [, closing, name, selfClosing] = m;
    if (selfClosing) continue;
    if (closing) assert.equal(stack.pop(), name, `unbalanced </${name}>`);
    else stack.push(name);
  }
  assert.equal(stack.length, 0);
});

test('issue urls are built from the Jira self link', () => {
  assert.equal(load('2.4.0')[0].url, 'https://example.atlassian.net/browse/ORB-1');
});

// --- Jira write plans (pure: what gets written is decided by code) -------------

import { planMoveOut, fixVersionUpdate, pickTargetVersion, releaseGuard, planBlockerComments, isoDate } from '../src/plans.js';

test('move out: only keys really in the release are moved, others reported', () => {
  const plan = planMoveOut(load('2.4.0'), ['ORB-2', 'ORB-5', 'ORB-99', 'ORB-2'], null);
  assert.deepEqual(plan.toMove, ['ORB-2', 'ORB-5']);
  assert.deepEqual(plan.notInRelease, ['ORB-99']);
  assert.equal(plan.target, null);
});

test('move out: edit body removes the source version and only adds the target when given', () => {
  assert.deepEqual(fixVersionUpdate(10001, null), { update: { fixVersions: [{ remove: { id: '10001' } }] } });
  assert.deepEqual(fixVersionUpdate(10001, 10002), { update: { fixVersions: [{ remove: { id: '10001' } }, { add: { id: '10002' } }] } });
});

test('move out: target must exist, be unreleased and differ from the source', () => {
  const versions = [{ id: '1', name: '2.3.0', released: true }, { id: '2', name: '2.4.0', released: false }, { id: '3', name: '2.5.0', released: false }];
  const source = versions[1];
  assert.equal(pickTargetVersion(versions, source, '', matchVersion).target, null);
  assert.equal(pickTargetVersion(versions, source, '2.5', matchVersion).target.id, '3');
  assert.ok(pickTargetVersion(versions, source, '2.4', matchVersion).error);
  assert.ok(pickTargetVersion(versions, source, '2.3', matchVersion).error);
  assert.ok(pickTargetVersion(versions, source, '9.9', matchVersion).error);
});

test('applying the descope gives the same score as the simulation (48)', () => {
  const remaining = load('2.4.0').filter((i) => !['ORB-2', 'ORB-5'].includes(i.key));
  assert.equal(assessReadiness(remaining).score, 48);
});

test('release gate: a NO-GO version is never released, a GO version is', () => {
  const v = { name: '2.4.0', released: false };
  assert.equal(releaseGuard(v, load('2.4.0')).allowed, false);
  assert.equal(releaseGuard(v, load('2.5.0')).allowed, true);
  assert.equal(releaseGuard({ ...v, released: true }, load('2.5.0')).allowed, false);
});

test('demo path: descope ORB-2 + ORB-5, close ORB-1, document ORB-3 -> GO 88, releasable', () => {
  const issues = load('2.4.0')
    .filter((i) => !['ORB-2', 'ORB-5'].includes(i.key))
    .map((i) => (i.key === 'ORB-1' ? { ...i, statusCategory: 'done', status: 'Done' } : i))
    .map((i) => (i.key === 'ORB-3' ? { ...i, description: `${i.description}\nMigration: call the v2 endpoint.` } : i));
  const g = releaseGuard({ name: '2.4.0', released: false }, issues);
  assert.equal(g.assessment.score, 88);
  assert.equal(g.allowed, true);
});

test('blocker comments: one per blocking issue, in ADF, citing the rule', () => {
  const plan = planBlockerComments('2.4.0', load('2.4.0'));
  assert.deepEqual(plan.map((p) => p.key), ['ORB-1', 'ORB-2', 'ORB-3']);
  assert.equal(plan[0].body.type, 'doc');
  assert.match(JSON.stringify(plan[2].body), /Migration/);
  assert.deepEqual(planBlockerComments('2.5.0', load('2.5.0')), []);
});

test('isoDate is yyyy-mm-dd', () => {
  assert.equal(isoDate(new Date('2026-12-21T09:30:00Z')), '2026-12-21');
});
