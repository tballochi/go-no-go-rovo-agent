/**
 * index.js
 *
 * Entry points for the Rovo actions declared in manifest.yml.
 * Each handler receives `payload` (the action inputs + a `context` object)
 * and returns a JSON object that the Rovo agent reads and explains.
 *
 * The handlers are thin: load data from Jira (jira.js), run the pure
 * deterministic logic (scoring.js, notes.js, record.js), shape a compact
 * answer. The language model never computes anything itself.
 *
 * Four actions write, and each one does exactly one kind of change:
 *  - moveIssuesOutOfRelease  takes named issues out of a version     (UPDATE)
 *  - commentOnBlockers       explains the block on each blocker      (CREATE)
 *  - releaseVersion          marks a GO version released in Jira     (UPDATE)
 *  - publishDecisionRecord   creates one Confluence page             (CREATE)
 * Their actionVerb is not GET, so Rovo asks the user to confirm before they
 * run (observed on a live site on 2026-12-18): a human approves every write.
 * What is written is decided by the pure functions in plans.js, never by the model.
 */
import { loadRelease, UserFacingError, editIssue, addComment, markVersionReleased } from './jira.js';
import { matchVersion } from './versions.js';
import { planMoveOut, fixVersionUpdate, pickTargetVersion, releaseGuard, planBlockerComments, isoDate } from './plans.js';
import { assessReadiness, simulateDescope, RULES, GO_THRESHOLD } from './scoring.js';
import { buildReleaseNotes } from './notes.js';
import { buildDecisionRecord } from './record.js';
import { resolveSpaceForUser, createPage } from './confluence.js';

/**
 * Project key from the action input, or from the Jira page the user is on.
 * Rovo passes `payload.context.jira.projectKey` when chat is opened from an issue.
 */
function projectFrom(payload) {
  return payload.project || payload.context?.jira?.projectKey || '';
}

/** "ORB-2, ORB-5 orb-7" -> ["ORB-2", "ORB-5", "ORB-7"] */
export function parseKeys(text) {
  return String(text || '').toUpperCase().match(/[A-Z][A-Z0-9]+-\d+/g) || [];
}

/**
 * Wraps a handler so that expected problems (unknown version, missing project)
 * come back as a structured answer the agent can relay, instead of a crash.
 */
function safe(handler) {
  return async (payload) => {
    try {
      return await handler(payload || {});
    } catch (error) {
      if (error instanceof UserFacingError) {
        return { ok: false, needsInput: true, message: error.message, ...error.extra };
      }
      // asUser() throws NEEDS_AUTHENTICATION_ERR when the user has not yet granted
      // the app's scopes. It must reach the platform, which then shows the user an
      // "Allow access" prompt. Swallowing it would block the consent flow.
      // The Forge log shows it as "[NEEDS_AUTHENTICATION_ERR: ...]", i.e. as the error name.
      const tag = [error?.name, error?.code, error?.message].join(' ');
      if (tag.includes('NEEDS_AUTHENTICATION_ERR')) {
        throw error;
      }
      console.error('Go/No-Go action failed', error);
      return { ok: false, message: 'Jira or Confluence could not be reached. No result was computed, so nothing should be inferred.', error: String(error.message || error) };
    }
  };
}

/** Header shared by every answer: what was read, so the agent can cite it. */
const header = ({ project, version, issues }) => ({
  ok: true,
  project: { key: project.key, name: project.name },
  version: { name: version.name, released: version.released, releaseDate: version.releaseDate },
  issueCount: issues.length,
});

const rulebook = () => Object.entries(RULES).map(([id, r]) => ({ id, severity: r.severity, weight: r.weight, title: r.title, explain: r.explain }));
const scoringRule = `score = max(0, 100 - sum of rule weights). GO requires zero blockers and score >= ${GO_THRESHOLD}.`;

/** Action 1: the raw facts of a release, compact. */
export const getReleaseIssues = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  return {
    ...header(release),
    issues: release.issues.map((i) => ({
      key: i.key,
      summary: i.summary,
      type: i.type,
      status: i.status,
      done: i.statusCategory === 'done',
      priority: i.priority,
      labels: i.labels,
      theme: i.components[0] || null,
      storyPoints: i.storyPoints,
      hasDescription: i.description.length > 0,
    })),
  };
});

/** Action 2: the deterministic gate, with an optional descoping simulation. */
export const assessRelease = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const descope = parseKeys(payload.descope);
  if (descope.length > 0) {
    const sim = simulateDescope(release.issues, descope);
    return {
      ...header(release),
      mode: 'SIMULATION: nothing was changed in Jira',
      excluded: sim.excluded,
      notInRelease: sim.notInRelease,
      before: sim.baseline,
      after: { verdict: sim.simulated.verdict, score: sim.simulated.score, formula: sim.simulated.formula, reasons: sim.simulated.reasons },
      delta: sim.delta,
      remainingFindings: sim.simulated.findings,
      scoring: scoringRule,
    };
  }
  const assessment = assessReadiness(release.issues);
  return { ...header(release), mode: 'LIVE', ...assessment, rulebook: rulebook(), scoring: scoringRule };
});

/** Action 3: the release notes draft, with the verdict attached as a warning. */
export const draftReleaseNotes = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const assessment = assessReadiness(release.issues);
  const notes = buildReleaseNotes(release.version.name, release.issues);
  return {
    ...header(release),
    verdict: assessment.verdict,
    score: assessment.score,
    blockers: assessment.findings.filter((f) => f.severity === 'blocker').map((f) => ({ key: f.key, rule: f.rule })),
    notes: { markdown: notes.markdown, shipped: notes.shipped, excluded: notes.excluded, themes: notes.themes },
  };
});

/**
 * Action 4: publish the decision record as a new Confluence page.
 * Runs only after the user confirmed Rovo's confirmation card (actionVerb CREATE).
 */
export const publishDecisionRecord = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  // The accountId comes from the Forge context, never from the inputs (inputs are model-controlled).
  const accountId = payload.context?.accountId;
  const space = await resolveSpaceForUser(payload.space, accountId);
  const assessment = assessReadiness(release.issues);
  const notes = buildReleaseNotes(release.version.name, release.issues);
  const issueUrls = Object.fromEntries(release.issues.map((i) => [i.key, i.url]));
  const record = buildDecisionRecord({
    project: release.project, version: release.version, assessment, notes, issueUrls, generatedAt: new Date(),
  });

  const page = await createPage(space, record.title, record.storage);
  return { ok: true, published: true, space: space.key, page, verdict: assessment.verdict, score: assessment.score };
});

/** Short live assessment, returned after every Jira write so the agent shows the new state. */
const liveSummary = (issues) => {
  const a = assessReadiness(issues);
  return { verdict: a.verdict, score: a.score, formula: a.formula, blockers: a.findings.filter((f) => f.severity === 'blocker').map((f) => ({ key: f.key, rule: f.rule, detail: f.detail })) };
};

/**
 * Action 5: really move issues out of a release (the "apply" step after a simulation).
 * Runs only after the user confirmed Rovo's card (actionVerb UPDATE).
 * Each issue is edited separately, so one refusal does not hide the others.
 */
export const moveIssuesOutOfRelease = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const keys = parseKeys(payload.keys);
  if (keys.length === 0) throw new UserFacingError('Which Jira keys should I move out of the release? For example "ORB-2, ORB-5".');

  const picked = pickTargetVersion(release.versions, release.version, payload.targetVersion, matchVersion);
  if (picked.error) throw new UserFacingError(picked.error, { availableVersions: picked.availableVersions });

  const before = liveSummary(release.issues);
  const plan = planMoveOut(release.issues, keys, picked.target);
  const moved = [];
  const failed = [];
  for (const key of plan.toMove) {
    try {
      await editIssue(key, fixVersionUpdate(release.version.id, plan.target?.id));
      moved.push(key);
    } catch (error) {
      failed.push({ key, reason: error instanceof UserFacingError ? error.message : 'Jira rejected the edit.' });
    }
  }

  // New state = the release minus the issues Jira accepted to move. We do not
  // search Jira again here: its search index can lag a few seconds behind an edit.
  const remaining = release.issues.filter((i) => !moved.includes(i.key));
  return {
    ...header({ ...release, issues: remaining }),
    mode: 'APPLIED: Jira was changed',
    moved,
    movedTo: plan.target ? plan.target.name : 'no fix version (unscheduled)',
    notInRelease: plan.notInRelease,
    failed,
    before: { verdict: before.verdict, score: before.score },
    after: liveSummary(remaining),
  };
});

/**
 * Action 6: post one factual comment on each blocking issue, so the owners know
 * what blocks the release and how to clear it. actionVerb CREATE (confirmation card).
 */
export const commentOnBlockers = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const plan = planBlockerComments(release.version.name, release.issues);
  if (plan.length === 0) return { ...header(release), commented: [], message: 'No blocker in this release, so no comment was posted.' };
  const commented = [];
  const failed = [];
  for (const item of plan) {
    try {
      const id = await addComment(item.key, item.body);
      commented.push({ key: item.key, rules: item.rules, commentId: id });
    } catch (error) {
      failed.push({ key: item.key, reason: error instanceof UserFacingError ? error.message : 'Jira rejected the comment.' });
    }
  }
  return { ...header(release), mode: 'APPLIED: comments posted in Jira', commented, failed };
});

/**
 * Action 7: mark the version released in Jira, only if the gate says GO.
 * The gate is re-computed here from live Jira data: an earlier answer is never trusted.
 * actionVerb UPDATE (confirmation card).
 */
export const releaseVersion = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const guard = releaseGuard(release.version, release.issues);
  if (!guard.allowed) {
    return {
      ...header(release),
      released: false,
      message: `${guard.reason} Nothing was changed in Jira.`,
      verdict: guard.assessment.verdict,
      score: guard.assessment.score,
      blockers: guard.assessment.findings.filter((f) => f.severity === 'blocker').map((f) => ({ key: f.key, rule: f.rule })),
    };
  }
  const version = await markVersionReleased(release.version.id, isoDate(new Date()));
  return {
    ...header(release),
    mode: 'APPLIED: version released in Jira',
    released: true,
    version,
    verdict: guard.assessment.verdict,
    score: guard.assessment.score,
    formula: guard.assessment.formula,
  };
});
