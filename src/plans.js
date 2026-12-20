/**
 * plans.js
 *
 * Pure decision logic for the three Jira write actions. No network here, so
 * every rule below is unit tested (test/release.test.js).
 *
 * Each function turns "what the user asked" + "what Jira returned" into a plan
 * the handler then executes. Keeping the decision in pure code means the
 * language model never decides what gets written: it only passes inputs, and
 * the code refuses anything outside the rules.
 */
import { assessReadiness, RULES } from './scoring.js';

/**
 * Plans moving issues out of a release.
 * Only keys that really are in the release are moved; others are reported back.
 *
 * @param {object[]} issues     normalized issues of the release
 * @param {string[]} keys       keys the user asked to move out
 * @param {object|null} target  version to move them into, or null to unschedule them
 * @returns {{ toMove: string[], notInRelease: string[], target: object|null }}
 */
export function planMoveOut(issues, keys, target) {
  const inRelease = new Set(issues.map((i) => i.key));
  const unique = [...new Set(keys)];
  return {
    toMove: unique.filter((k) => inRelease.has(k)),
    notInRelease: unique.filter((k) => !inRelease.has(k)),
    target: target || null,
  };
}

/**
 * Body of the Jira "Edit issue" request that takes an issue out of one version
 * and, optionally, puts it into another. Uses the documented `update` map with
 * add/remove operations, so the issue's other fix versions are left untouched.
 */
export function fixVersionUpdate(fromVersionId, toVersionId) {
  const ops = [{ remove: { id: String(fromVersionId) } }];
  if (toVersionId) ops.push({ add: { id: String(toVersionId) } });
  return { update: { fixVersions: ops } };
}

/**
 * Picks the version to move issues into.
 * - If the user named one, it must exist, be unreleased and differ from the source.
 * - If not, null: the issues are unscheduled (no fix version for this release).
 * Returns { target } or { error } (a message the user can act on).
 */
export function pickTargetVersion(versions, source, targetInput, matchVersion) {
  const wanted = String(targetInput || '').trim();
  if (!wanted) return { target: null };
  const { version, candidates } = matchVersion(versions, wanted);
  if (!version) {
    return { error: `Version "${wanted}" is ambiguous or not found.`, availableVersions: candidates.filter((v) => !v.released).map((v) => v.name) };
  }
  if (version.id === source.id) return { error: `"${version.name}" is the release the issues are leaving. Pick another version.` };
  if (version.released) return { error: `"${version.name}" is already released. Pick an unreleased version.` };
  return { target: version };
}

/**
 * The release gate, enforced in code: a version can only be marked released
 * when the deterministic assessment says GO. The model cannot talk its way past it.
 * @returns {{ allowed: boolean, reason?: string, assessment: object }}
 */
export function releaseGuard(version, issues, cfg) {
  const assessment = assessReadiness(issues, cfg);
  if (version.released) return { allowed: false, reason: `Version ${version.name} is already released.`, assessment };
  if (assessment.verdict !== 'GO') {
    return {
      allowed: false,
      reason: `Version ${version.name} is NO-GO (score ${assessment.score}/100). Go/No-Go only releases a version that passes the gate.`,
      assessment,
    };
  }
  return { allowed: true, assessment };
}

/** Today's date as yyyy-mm-dd (the ISO 8601 format Jira expects for releaseDate). */
export const isoDate = (date) => date.toISOString().slice(0, 10);

/**
 * Plans one comment per blocking issue (several blockers on one issue are merged).
 * @returns {{ key: string, rules: string[], body: object }[]} body is ADF
 */
export function planBlockerComments(versionName, issues, cfg) {
  const { findings, score } = assessReadiness(issues, cfg);
  const byKey = new Map();
  for (const f of findings.filter((x) => x.severity === 'blocker')) {
    if (!byKey.has(f.key)) byKey.set(f.key, []);
    byKey.get(f.key).push(f);
  }
  return [...byKey.entries()].map(([key, list]) => ({
    key,
    rules: list.map((f) => f.rule),
    body: blockerCommentAdf(versionName, score, list, cfg),
  }));
}

/** Atlassian Document Format body of a blocker comment. Plain, factual, no emoji. */
export function blockerCommentAdf(versionName, score, findings, cfg) {
  const text = (t, marks) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
  const para = (...content) => ({ type: 'paragraph', content });
  return {
    type: 'doc',
    version: 1,
    content: [
      para(text('Go/No-Go: this issue blocks release ', null), text(versionName, [{ type: 'strong' }]), text(` (current score ${score}/100, NO-GO).`)),
      {
        type: 'bulletList',
        content: findings.map((f) => ({
          type: 'listItem',
          content: [para(text(`${RULES[f.rule].title}: `, [{ type: 'strong' }]), text(f.detail || RULES[f.rule].explain))],
        })),
      },
      para(text('What clears it: ', [{ type: 'strong' }]), text(findings.map((f) => howToClear(f.rule, cfg)).join(' '))),
      para(text('Posted by the Go/No-Go Rovo agent after the Product Owner confirmed.', [{ type: 'em' }])),
    ],
  };
}

/** The concrete fix for each blocking rule, as the scoring rules define it. */
export function howToClear(rule, cfg) {
  const keyword = cfg?.migrationKeyword ? cfg.migrationKeyword.charAt(0).toUpperCase() + cfg.migrationKeyword.slice(1) : 'Migration';
  if (rule === 'CRITICAL_BUG_OPEN') return 'Fix the bug and move it to Done, or move it out of the release.';
  if (rule === 'BREAKING_CHANGE_UNDOCUMENTED') return `Add a "${keyword}" section to the description explaining what users must change.`;
  return 'Resolve it or move it out of the release.';
}
