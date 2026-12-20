/**
 * scoring.js
 *
 * The deterministic release gate. Given normalised issues (see normalize.js),
 * it returns a readiness score, a GO / NO-GO verdict and a list of findings.
 * Every finding carries the Jira key of the issue that caused it.
 *
 * Design principles:
 *  - Pure function, no I/O, no randomness, no AI: the same input always gives
 *    the same output. This is what makes the verdict provable and testable.
 *  - Every rule is a small named predicate with a fixed weight. The weights
 *    and thresholds are exported so the agent (and the README) can explain them.
 *  - The language model never computes the score. It only reads this output.
 *  - A team can tune thresholds, names and weights (config.js). Every function
 *    takes that configuration as an optional last argument; without it, the
 *    default rules apply. Blocker rules always block, whatever the configuration.
 */
import { DEFAULT_CONFIG } from './config.js';

/**
 * The rules. `weight` is the number of points removed from 100 for each
 * finding. `severity` drives the verdict: any blocker means NO-GO.
 */
export const RULES = {
  CRITICAL_BUG_OPEN: {
    severity: 'blocker',
    weight: 20,
    title: 'Critical bug still open',
    explain: 'A bug with a critical or highest priority is not done.',
  },
  BREAKING_CHANGE_UNDOCUMENTED: {
    severity: 'blocker',
    weight: 20,
    title: 'Breaking change without migration notes',
    explain: 'The issue is labelled breaking-change but its description has no "Migration" section.',
  },
  UNFINISHED_ISSUE: {
    severity: 'major',
    weight: 8,
    title: 'Issue not done',
    explain: 'The issue is assigned to the release but its status is not in the Done category.',
  },
  MISSING_DESCRIPTION: {
    severity: 'minor',
    weight: 3,
    title: 'Missing description',
    explain: `The description is empty or shorter than ${20} characters, so it cannot back a release note.`,
  },
  UNESTIMATED: {
    severity: 'minor',
    weight: 3,
    title: 'Not estimated',
    explain: 'A story or task (not a bug, epic or sub-task) has no story points.',
  },
};

/** Default score at or above which a release with no blocker is a GO. */
export const GO_THRESHOLD = DEFAULT_CONFIG.goThreshold;

/** Default minimum description length (trimmed) for a description to count. */
export const MIN_DESCRIPTION_LENGTH = DEFAULT_CONFIG.minDescriptionLength;

/** Default priority names treated as critical. Compared case-insensitively. */
export const CRITICAL_PRIORITIES = DEFAULT_CONFIG.criticalPriorities;

/** Default labels that mark a breaking change. Compared case-insensitively. */
export const BREAKING_LABELS = DEFAULT_CONFIG.breakingLabels;

const escapeRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// --- small predicates, exported for unit tests ---------------------------------

export const isDone = (issue) => issue.statusCategory === 'done';

export const isCritical = (issue, cfg = DEFAULT_CONFIG) =>
  issue.priority != null && cfg.criticalPriorities.includes(issue.priority.toLowerCase());

export const isBreaking = (issue, cfg = DEFAULT_CONFIG) =>
  issue.labels.some((label) => cfg.breakingLabels.includes(label.toLowerCase()));

/** A breaking change is documented when its description mentions the migration keyword ("Migration" by default). */
export const hasMigrationNotes = (issue, cfg = DEFAULT_CONFIG) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(cfg.migrationKeyword)}($|[^\\p{L}\\p{N}])`, 'iu').test(issue.description);

/** Story points are expected on standard issues (not epics, not sub-tasks) that are not bugs. */
export const needsEstimate = (issue) => issue.hierarchyLevel === 0 && !issue.isSubtask && !issue.isBug;

/**
 * Runs every rule against every issue and returns the findings.
 * Order is stable: by severity (blockers first), then by issue key number.
 *
 * @param {ReturnType<import('./normalize.js').normalizeIssue>[]} issues
 * @returns {{ rule: string, severity: string, key: string, summary: string, detail: string }[]}
 */
export function findRisks(issues, cfg = DEFAULT_CONFIG) {
  const findings = [];
  // A rule whose team weight is 0 is switched off (only non-blocker rules can be).
  const add = (rule, issue, detail) => {
    if (cfg.weights[rule] === 0) return;
    findings.push({ rule, severity: RULES[rule].severity, key: issue.key, summary: issue.summary, detail });
  };

  for (const issue of issues) {
    const criticalOpenBug = issue.isBug && isCritical(issue, cfg) && !isDone(issue);
    if (criticalOpenBug) {
      add('CRITICAL_BUG_OPEN', issue, `Priority ${issue.priority}, status ${issue.status}.`);
    }
    if (isBreaking(issue, cfg) && !hasMigrationNotes(issue, cfg)) {
      const keyword = cfg.migrationKeyword.charAt(0).toUpperCase() + cfg.migrationKeyword.slice(1);
      add('BREAKING_CHANGE_UNDOCUMENTED', issue, `Labelled breaking-change, no "${keyword}" section in the description.`);
    }
    // An open critical bug is already a blocker: do not count it twice as "unfinished".
    if (!isDone(issue) && !criticalOpenBug) {
      add('UNFINISHED_ISSUE', issue, `Status ${issue.status}.`);
    }
    if (issue.description.length < cfg.minDescriptionLength) {
      add('MISSING_DESCRIPTION', issue,
        issue.description.length === 0 ? 'Description is empty.' : `Description is only "${issue.description}".`);
    }
    if (needsEstimate(issue) && issue.storyPoints == null) {
      add('UNESTIMATED', issue, `${issue.type} without story points.`);
    }
  }

  const severityRank = { blocker: 0, major: 1, minor: 2 };
  const keyNumber = (key) => Number(String(key).split('-').pop()) || 0;
  return findings.sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || keyNumber(a.key) - keyNumber(b.key),
  );
}

/**
 * Computes the full readiness assessment for one release.
 *
 * @param {ReturnType<import('./normalize.js').normalizeIssue>[]} issues
 * @returns {{
 *   verdict: 'GO'|'NO-GO', score: number, threshold: number, reasons: string[],
 *   counts: { blocker: number, major: number, minor: number },
 *   stats: { issues: number, done: number, notDone: number, pointsTotal: number, pointsDone: number },
 *   findings: ReturnType<typeof findRisks>
 * }}
 */
export function assessReadiness(issues, cfg = DEFAULT_CONFIG) {
  const findings = findRisks(issues, cfg);
  const counts = { blocker: 0, major: 0, minor: 0 };
  let penalty = 0;
  for (const f of findings) {
    counts[f.severity] += 1;
    penalty += cfg.weights[f.rule];
  }
  const threshold = cfg.goThreshold;
  const score = Math.max(0, 100 - penalty);

  const done = issues.filter(isDone);
  const sumPoints = (list) => list.reduce((sum, i) => sum + (i.storyPoints || 0), 0);
  const stats = {
    issues: issues.length,
    done: done.length,
    notDone: issues.length - done.length,
    pointsTotal: sumPoints(issues),
    pointsDone: sumPoints(done),
  };

  // The verdict is a gate, not an opinion: explicit, ordered reasons.
  const reasons = [];
  if (issues.length === 0) reasons.push('No issues are assigned to this version.');
  if (counts.blocker > 0) reasons.push(`${counts.blocker} blocker(s) found.`);
  if (score < threshold) reasons.push(`Score ${score} is below the GO threshold of ${threshold}.`);
  const verdict = reasons.length === 0 ? 'GO' : 'NO-GO';
  if (verdict === 'GO') reasons.push(`No blocker and score ${score} is at or above ${threshold}.`);

  const { breakdown, formula } = explainScore(findings, score, cfg);
  return { verdict, score, threshold, reasons, formula, breakdown, counts, stats, findings };
}

/**
 * Shows the arithmetic behind the score, one term per rule, in rule order.
 * Example: "100 - 2x20 (Critical bug still open) - 1x8 (Issue not done) = 52".
 * This is what makes the number auditable by a human in one glance.
 */
export function explainScore(findings, score, cfg = DEFAULT_CONFIG) {
  const breakdown = Object.entries(RULES)
    .map(([rule, def]) => {
      const keys = findings.filter((f) => f.rule === rule).map((f) => f.key);
      const weight = cfg.weights[rule];
      return { rule, title: def.title, severity: def.severity, count: keys.length, weight, pointsLost: keys.length * weight, keys };
    })
    .filter((line) => line.count > 0);
  const terms = breakdown.map((l) => ` - ${l.count}x${l.weight} (${l.title})`).join('');
  const floored = 100 - breakdown.reduce((s, l) => s + l.pointsLost, 0) < 0 ? ' (floored at 0)' : '';
  return { breakdown, formula: `100${terms} = ${score}${floored}` };
}

/**
 * "What if we take these issues out of the release?" The PO's real lever on a
 * Friday. Re-runs the exact same gate on the remaining issues, so the answer
 * is as deterministic as the baseline.
 *
 * @param {object[]} issues Normalised issues of the version.
 * @param {string[]} keysToExclude Issue keys the PO proposes to move out.
 */
export function simulateDescope(issues, keysToExclude, cfg = DEFAULT_CONFIG) {
  const wanted = [...new Set(keysToExclude.map((k) => String(k).trim().toUpperCase()).filter(Boolean))];
  const inRelease = new Set(issues.map((i) => i.key));
  const excluded = wanted.filter((k) => inRelease.has(k));
  const notInRelease = wanted.filter((k) => !inRelease.has(k));
  const baseline = assessReadiness(issues, cfg);
  const simulated = assessReadiness(issues.filter((i) => !excluded.includes(i.key)), cfg);
  return {
    excluded,
    notInRelease,
    baseline: { verdict: baseline.verdict, score: baseline.score },
    simulated,
    delta: simulated.score - baseline.score,
  };
}
