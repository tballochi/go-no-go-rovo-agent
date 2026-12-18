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
 * Only `publishDecisionRecord` writes (one new Confluence page). Its actionVerb
 * is CREATE, so Rovo shows the user a confirmation card before running it
 * (observed on a live site on 2026-12-18): a human approves every write.
 */
import { loadRelease, UserFacingError } from './jira.js';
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
