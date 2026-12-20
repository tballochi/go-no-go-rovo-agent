/**
 * Synthetic benchmark for the Go/No-Go gate. Run with `npm run bench`.
 *
 * What it does
 *  - Generates many fictional Jira versions as RAW /rest/api/3/search/jql
 *    responses (ADF descriptions, status categories, localised names, two story
 *    point custom fields), with a seeded random generator, so every run is identical.
 *  - Plants risks on purpose and records the ground truth WHILE generating, by
 *    construction. The ground truth never calls the code under test.
 *  - Adds traps that must NOT be flagged: a critical bug that is already done,
 *    a breaking change that has its "Migration" section, epics, sub-tasks and bugs
 *    without story points, descriptions of exactly 20 characters.
 *  - Runs the real pipeline (normalize.js -> scoring.js -> plans.js) and measures
 *    recall, precision, score agreement, determinism, the release guard and speed.
 *
 * What it does NOT prove
 *  - It checks that the code implements its written rules on varied data. It says
 *    nothing about whether those rules are the right ones for a given team, or
 *    about accuracy on real-world backlogs. All data is generated and fictional.
 */
import { normalizeIssue } from '../src/normalize.js';
import { assessReadiness, findRisks, RULES, GO_THRESHOLD } from '../src/scoring.js';
import { releaseGuard } from '../src/plans.js';
import { cloneDefault, BLOCKER_RULES } from '../src/config.js';

// ---------- deterministic random generator (mulberry32) ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = Number(process.env.SEED || 42);
const VERSIONS = Number(process.env.VERSIONS || 500);
const rand = rng(SEED);
// Separate stream for the team rules, so adding them does not change the generated data.
const teamRand = rng(SEED + 1000003);
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;

// Localised names seen on real sites (English and French), to exercise normalisation.
const TYPES = {
  story: [{ name: 'Story', hierarchyLevel: 0, subtask: false }],
  task: [{ name: 'Task', hierarchyLevel: 0, subtask: false }, { name: 'Tâche', hierarchyLevel: 0, subtask: false }],
  bug: [{ name: 'Bug', hierarchyLevel: 0, subtask: false }, { name: 'Bogue', hierarchyLevel: 0, subtask: false }],
  epic: [{ name: 'Epic', hierarchyLevel: 1, subtask: false }],
  subtask: [{ name: 'Subtask', hierarchyLevel: -1, subtask: true }, { name: 'Sous-tâche', hierarchyLevel: -1, subtask: true }],
};
const STATUS = {
  done: [{ name: 'Done', statusCategory: { key: 'done' } }, { name: 'Terminé(e)', statusCategory: { key: 'done' } }],
  open: [{ name: 'To Do', statusCategory: { key: 'new' } }, { name: 'À faire', statusCategory: { key: 'new' } }, { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, { name: 'En cours', statusCategory: { key: 'indeterminate' } }],
};
const CRITICAL = ['Critical', 'Highest', 'Critique', 'Très haute', 'Blocker'];
const NORMAL = ['Medium', 'High', 'Low', 'Moyenne', 'Haute', null];
const BREAKING = ['breaking-change', 'Breaking-Change', 'breaking', 'BREAKING'];
const OTHER_LABELS = ['mobile', 'backend', 'ux', 'tech-debt', 'perf'];
const THEMES = ['Payments', 'Onboarding', 'Notifications', 'Settings', 'Performance', 'Authentication'];
const SP_FIELDS = ['customfield_10016', 'customfield_10026'];

const adf = (...paragraphs) => ({
  type: 'doc',
  version: 1,
  content: paragraphs.map((p) => (p.heading
    ? { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: p.heading }] }
    : { type: 'paragraph', content: [{ type: 'text', text: p }] })),
});
const LONG = 'Fictional benchmark issue with a description long enough to back a release note.';

/** One raw issue plus the risks it was built to have (ground truth). */
function makeIssue(project, n) {
  const key = `${project}-${n}`;
  const truth = [];
  const kind = pick(['story', 'story', 'task', 'task', 'bug', 'bug', 'epic', 'subtask']);
  const type = pick(TYPES[kind]);
  const isBug = kind === 'bug';
  const done = chance(0.75);
  const status = pick(done ? STATUS.done : STATUS.open);
  const fields = {
    summary: `Fictional ${kind} ${n}`,
    issuetype: type,
    status,
    priority: null,
    labels: chance(0.3) ? [pick(OTHER_LABELS)] : [],
    components: chance(0.85) ? [{ name: pick(THEMES) }] : [],
    description: adf(LONG),
  };

  // Priority: critical bugs are the main blocker.
  const critical = chance(isBug ? 0.25 : 0.05);
  const priorityName = critical ? pick(CRITICAL) : pick(NORMAL);
  fields.priority = priorityName ? { name: priorityName } : null;
  const criticalOpenBug = isBug && critical && !done;
  if (criticalOpenBug) truth.push('CRITICAL_BUG_OPEN');

  // Unfinished issues (an open critical bug is not counted twice).
  if (!done && !criticalOpenBug) truth.push('UNFINISHED_ISSUE');

  // Descriptions: empty, too short (19 chars), or exactly 20 chars (trap: not a risk).
  const d = rand();
  let descriptionOk = true;
  if (d < 0.06) { fields.description = null; descriptionOk = false; truth.push('MISSING_DESCRIPTION'); }
  else if (d < 0.09) { fields.description = adf('x'.repeat(19)); descriptionOk = false; truth.push('MISSING_DESCRIPTION'); }
  else if (d < 0.12) { fields.description = adf('y'.repeat(20)); descriptionOk = false; }

  // Breaking change, documented or not (documented ones are traps).
  // Only an issue with a normal description can carry its Migration section.
  if (chance(0.08)) {
    fields.labels.push(pick(BREAKING));
    if (descriptionOk && chance(0.5)) {
      fields.description = adf(LONG, { heading: pick(['Migration', 'migration', 'MIGRATION']) }, 'Clients must call the v2 endpoint.');
    } else {
      truth.push('BREAKING_CHANGE_UNDOCUMENTED');
    }
  }

  // Story points on one of two custom fields; only standard non-bug issues need them.
  const needsEstimate = (kind === 'story' || kind === 'task');
  if (chance(0.85)) fields[pick(SP_FIELDS)] = pick([1, 2, 3, 5, 8, 13]);
  else if (needsEstimate) truth.push('UNESTIMATED');

  return {
    raw: { key, self: `https://example.invalid/rest/api/3/issue/${n}`, fields },
    truth: truth.map((rule) => `${key}:${rule}`),
  };
}

function makeVersion(i) {
  const project = `FX${i % 7}`;
  const size = 3 + Math.floor(rand() * 58); // 3 to 60 issues
  const issues = [];
  for (let n = 1; n <= size; n += 1) issues.push(makeIssue(project, i * 100 + n));
  // Every 10th version is forced clean, so GO verdicts are exercised too.
  if (i % 10 === 0) {
    for (const it of issues) {
      const f = it.raw.fields;
      f.status = STATUS.done[0];
      f.labels = f.labels.filter((l) => !BREAKING.includes(l));
      f.description = adf(LONG);
      if (it.raw.fields.issuetype.hierarchyLevel === 0) f[SP_FIELDS[0]] = 3;
      it.truth = [];
    }
  }
  return issues;
}

/** Expected score, from the ground truth only. */
const expectedScore = (truthKeys) => Math.max(0, 100 - truthKeys.reduce((s, t) => s + RULES[t.split(':')[1]].weight, 0));

// ---------- run ----------
let issuesTotal = 0;
let planted = 0;
let found = 0;
let truePositives = 0;
let scoreAgree = 0;
let verdictAgree = 0;
let deterministic = 0;
let goVersions = 0;
let guardViolations = 0;
let guardChecks = 0;
let teamChecks = 0;
let teamScoreAgree = 0;
let teamBlockerLeaks = 0;
const perRule = Object.fromEntries(Object.keys(RULES).map((r) => [r, { planted: 0, found: 0 }]));
const misses = [];
const falseAlarms = [];
let elapsedMs = 0;

for (let i = 0; i < VERSIONS; i += 1) {
  const generated = makeVersion(i);
  const truth = new Set(generated.flatMap((g) => g.truth));
  const raws = generated.map((g) => g.raw);
  issuesTotal += raws.length;

  const t0 = process.hrtime.bigint();
  const issues = raws.map((r) => normalizeIssue(r, SP_FIELDS));
  const assessment = assessReadiness(issues);
  elapsedMs += Number(process.hrtime.bigint() - t0) / 1e6;

  const got = new Set(assessment.findings.map((f) => `${f.key}:${f.rule}`));
  planted += truth.size;
  found += got.size;
  for (const t of truth) {
    perRule[t.split(':')[1]].planted += 1;
    if (got.has(t)) { truePositives += 1; perRule[t.split(':')[1]].found += 1; } else misses.push(t);
  }
  for (const g of got) if (!truth.has(g)) falseAlarms.push(g);

  const exp = expectedScore([...truth]);
  const expBlockers = [...truth].some((t) => RULES[t.split(':')[1]].severity === 'blocker');
  const expVerdict = raws.length > 0 && !expBlockers && exp >= GO_THRESHOLD ? 'GO' : 'NO-GO';
  if (assessment.score === exp) scoreAgree += 1;
  if (assessment.verdict === expVerdict) verdictAgree += 1;
  if (assessment.verdict === 'GO') goVersions += 1;

  // Determinism: same issues in reverse order must give exactly the same answer.
  const again = assessReadiness([...issues].reverse());
  if (JSON.stringify(again) === JSON.stringify(assessment)) deterministic += 1;

  // Team rules: a random but valid team configuration (threshold and weights).
  // The expected score is recomputed from the ground truth with the team weights,
  // and a version with a planted blocker must stay NO-GO whatever the team chose.
  const team = cloneDefault();
  team.goThreshold = Math.floor(teamRand() * 101);
  for (const rule of Object.keys(team.weights)) {
    team.weights[rule] = BLOCKER_RULES.includes(rule) ? 1 + Math.floor(teamRand() * 40) : Math.floor(teamRand() * 21);
  }
  const teamA = assessReadiness(issues, team);
  const teamExp = Math.max(0, 100 - [...truth].reduce((sum, t) => sum + team.weights[t.split(':')[1]], 0));
  teamChecks += 1;
  if (teamA.score === teamExp) teamScoreAgree += 1;
  if (expBlockers && (teamA.verdict === 'GO' || releaseGuard({ name: `v${i}`, released: false }, issues, team).allowed)) teamBlockerLeaks += 1;

  // Release guard: a NO-GO version must never be allowed.
  guardChecks += 1;
  const g = releaseGuard({ name: `v${i}`, released: false }, issues);
  if (g.allowed !== (assessment.verdict === 'GO')) guardViolations += 1;
}

const pct = (a, b) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(1)}%`);
const result = {
  seed: SEED,
  versions: VERSIONS,
  issues: issuesTotal,
  plantedRisks: planted,
  recall: `${truePositives}/${planted} (${pct(truePositives, planted)})`,
  precision: `${truePositives}/${found} (${pct(truePositives, found)})`,
  perRule: Object.fromEntries(Object.entries(perRule).map(([r, v]) => [r, `${v.found}/${v.planted}`])),
  scoreMatchesGroundTruth: `${scoreAgree}/${VERSIONS}`,
  verdictMatchesGroundTruth: `${verdictAgree}/${VERSIONS}`,
  goVersions,
  deterministicUnderReordering: `${deterministic}/${VERSIONS}`,
  releaseGuardViolations: `${guardViolations}/${guardChecks}`,
  teamRulesScoreMatches: `${teamScoreAgree}/${teamChecks}`,
  teamRulesBlockerLeaks: `${teamBlockerLeaks}/${teamChecks}`,
  avgMsPerVersion: Number((elapsedMs / VERSIONS).toFixed(3)),
  firstMisses: misses.slice(0, 5),
  firstFalseAlarms: falseAlarms.slice(0, 5),
};
console.log(JSON.stringify(result, null, 2));
if (misses.length || falseAlarms.length || guardViolations || deterministic !== VERSIONS || teamBlockerLeaks || teamScoreAgree !== teamChecks) process.exitCode = 1;
