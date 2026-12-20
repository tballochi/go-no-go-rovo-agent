/**
 * Team rules (src/config.js): a project can tune the gate, but blockers always block.
 * Uses the same raw Jira fixture as release.test.js.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeIssue } from '../src/normalize.js';
import { assessReadiness, findRisks } from '../src/scoring.js';
import { releaseGuard } from '../src/plans.js';
import { buildDecisionRecord } from '../src/record.js';
import { buildReleaseNotes } from '../src/notes.js';
import { DEFAULT_CONFIG, resolveConfig, planConfigChange, parseWeights, describeConfig, cloneDefault } from '../src/config.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/orb-raw.json', import.meta.url)));
const spIds = raw.storyPointFields.map((f) => f.id);
const load = (version) => raw.search[version].issues.map((i) => normalizeIssue(i, spIds));

test('no stored rules: defaults, and exactly the same result as before', () => {
  const r = resolveConfig(undefined);
  assert.equal(r.source, 'default');
  assert.deepEqual(r.config, cloneDefault());
  const issues = load('2.4.0');
  assert.deepEqual(assessReadiness(issues, r.config), assessReadiness(issues));
  assert.equal(assessReadiness(issues, r.config).score, 20);
});

test('stored rules are validated: bad fields fall back to defaults with a warning', () => {
  const r = resolveConfig({ goThreshold: 150, breakingLabels: [], weights: { CRITICAL_BUG_OPEN: 0, UNESTIMATED: 0, NOPE: 3 } });
  assert.equal(r.source, 'project');
  assert.equal(r.config.goThreshold, 80);
  assert.deepEqual(r.config.breakingLabels, [...DEFAULT_CONFIG.breakingLabels]);
  assert.equal(r.config.weights.CRITICAL_BUG_OPEN, 20, 'a blocker can never be switched off by a stored value');
  assert.equal(r.config.weights.UNESTIMATED, 0);
  assert.equal(r.warnings.length, 4);
  assert.equal(resolveConfig('garbage').source, 'default');
});

test('threshold change: same score, verdict follows the team threshold', () => {
  // The demo path after the fixes: ORB-1 done, ORB-3 documented, ORB-2 and ORB-5 out -> 88 with default rules.
  const fixed = load('2.4.0')
    .filter((i) => !['ORB-2', 'ORB-5'].includes(i.key))
    .map((i) => (i.key === 'ORB-1' ? { ...i, statusCategory: 'done', status: 'Done' } : i))
    .map((i) => (i.key === 'ORB-3' ? { ...i, description: `${i.description}\nMigration\nCall /v2/login.` } : i));
  assert.equal(assessReadiness(fixed).verdict, 'GO');
  const strict = planConfigChange(cloneDefault(), { goThreshold: '90' });
  assert.deepEqual(strict.changes, ['GO threshold 80 -> 90.']);
  const a = assessReadiness(fixed, strict.next);
  assert.equal(a.score, 88);
  assert.equal(a.verdict, 'NO-GO');
  assert.equal(a.threshold, 90);
  assert.equal(releaseGuard({ name: '2.4.0', released: false }, fixed, strict.next).allowed, false);
});

test('a lower threshold never lets a blocker through', () => {
  const lax = planConfigChange(cloneDefault(), { goThreshold: '0' }).next;
  const a = assessReadiness(load('2.4.0'), lax);
  assert.equal(a.verdict, 'NO-GO');
  assert.ok(a.counts.blocker > 0);
  assert.equal(releaseGuard({ name: '2.4.0', released: false }, load('2.4.0'), lax).allowed, false);
});

test('blocker rules cannot be switched off from the chat', () => {
  const p = planConfigChange(cloneDefault(), { weights: 'CRITICAL_BUG_OPEN=0' });
  assert.equal(p.errors.length, 1);
  assert.match(p.errors[0], /never switched off/);
  const ok = planConfigChange(cloneDefault(), { weights: 'critical bug=30' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.next.weights.CRITICAL_BUG_OPEN, 30);
});

test('switching off a minor rule removes its findings and its points', () => {
  const p = planConfigChange(cloneDefault(), { weights: 'not estimated=0' });
  assert.deepEqual(p.changes, ['UNESTIMATED weight 3 -> 0 (rule switched off).']);
  const a = assessReadiness(load('2.4.0'), p.next);
  assert.equal(a.findings.filter((f) => f.rule === 'UNESTIMATED').length, 0);
  assert.equal(a.score, 26); // 20 + 2x3 points no longer removed
  assert.ok(!a.formula.includes('Not estimated'));
  assert.deepEqual(describeConfig(p.next, 'project').switchedOff, ['UNESTIMATED']);
});

test('team label and keyword: a custom breaking-change convention is honoured', () => {
  const issue = { key: 'X-1', summary: 's', type: 'Story', isBug: false, hierarchyLevel: 0, isSubtask: false, status: 'Done', statusCategory: 'done', priority: 'Medium', labels: ['API-Break'], components: [], description: 'Clients must change their calls. See the upgrade guide.', storyPoints: 3 };
  assert.equal(findRisks([issue]).length, 0, 'unknown label: not a breaking change with default rules');
  const team = planConfigChange(cloneDefault(), { addBreakingLabels: 'api-break' }).next;
  assert.deepEqual(findRisks([issue], team).map((f) => f.rule), ['BREAKING_CHANGE_UNDOCUMENTED']);
  const documented = planConfigChange(team, { migrationKeyword: 'upgrade guide' }).next;
  assert.equal(findRisks([issue], documented).length, 0);
});

test('team priority names: P1 becomes critical', () => {
  const bug = { key: 'X-2', summary: 's', type: 'Bug', isBug: true, hierarchyLevel: 0, isSubtask: false, status: 'To Do', statusCategory: 'new', priority: 'P1', labels: [], components: [], description: 'A long enough description here.', storyPoints: null };
  assert.equal(findRisks([bug])[0].rule, 'UNFINISHED_ISSUE');
  const team = planConfigChange(cloneDefault(), { addCriticalPriorities: 'P1, P0' }).next;
  assert.deepEqual(team.criticalPriorities.slice(-2), ['p1', 'p0']);
  assert.equal(findRisks([bug], team)[0].rule, 'CRITICAL_BUG_OPEN');
});

test('change planning: errors, no-ops, removal limits and reset', () => {
  assert.equal(planConfigChange(cloneDefault(), { goThreshold: 'eighty' }).errors.length, 1);
  assert.deepEqual(planConfigChange(cloneDefault(), { goThreshold: '80' }).changes, []);
  assert.equal(planConfigChange(cloneDefault(), { removeBreakingLabels: 'breaking-change, breaking' }).errors.length, 1);
  const r = planConfigChange({ ...cloneDefault(), goThreshold: 60 }, { reset: 'true' });
  assert.deepEqual(r.next, cloneDefault());
  assert.deepEqual(parseWeights('foo=3').weights, {});
  assert.equal(parseWeights('foo=3').errors.length, 1);
});

test('the decision record states the rules it used', () => {
  const issues = load('2.4.0');
  const cfg = planConfigChange(cloneDefault(), { goThreshold: '70' }).next;
  const record = buildDecisionRecord({
    project: { key: 'ORB', name: 'Orbit' }, version: { name: '2.4.0' }, assessment: assessReadiness(issues, cfg),
    notes: buildReleaseNotes('2.4.0', issues, cfg), issueUrls: {}, generatedAt: new Date('2026-12-18T10:00:00Z'),
    rules: describeConfig(cfg, 'project'),
  });
  assert.match(record.storage, /Rules used:<\/strong> Team rules stored on this Jira project\. GO threshold 70\./);
  assert.match(record.storage, /at least 70\)/);
});
