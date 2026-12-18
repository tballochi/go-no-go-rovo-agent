/**
 * index.js
 *
 * Entry points for the three Rovo actions declared in manifest.yml.
 * Each handler receives `payload` (the action inputs + a `context` object)
 * and returns a JSON object that the Rovo agent reads and explains.
 *
 * The handlers are thin: load data from Jira (jira.js), run the pure
 * deterministic logic (scoring.js, notes.js), shape a compact answer.
 * The language model never computes anything itself.
 */
import { loadRelease, UserFacingError } from './jira.js';
import { assessReadiness, RULES, GO_THRESHOLD } from './scoring.js';
import { buildReleaseNotes } from './notes.js';

/**
 * Project key from the action input, or from the Jira page the user is on.
 * Rovo passes `payload.context.jira.projectKey` when chat is opened from an issue.
 */
function projectFrom(payload) {
  return payload.project || payload.context?.jira?.projectKey || '';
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
      console.error('Go/No-Go action failed', error);
      return { ok: false, message: 'Jira could not be read. No result was computed, so nothing should be inferred.', error: String(error.message || error) };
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

/** Action 2: the deterministic gate. */
export const assessRelease = safe(async (payload) => {
  const release = await loadRelease(projectFrom(payload), payload.version);
  const assessment = assessReadiness(release.issues);
  return {
    ...header(release),
    ...assessment,
    // The rulebook travels with the answer so the agent can explain every point lost.
    rulebook: Object.entries(RULES).map(([id, r]) => ({ id, severity: r.severity, weight: r.weight, title: r.title, explain: r.explain })),
    scoring: `score = max(0, 100 - sum of rule weights). GO requires zero blockers and score >= ${GO_THRESHOLD}.`,
  };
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
    notes,
  };
});
