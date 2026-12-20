/**
 * resolver.js
 *
 * Backend of the "Release gate" Jira project page (src/frontend/index.jsx).
 * The page calls these functions with `invoke()` from @forge/bridge.
 *
 * It uses exactly the same code as the Rovo actions: the same Jira reads (as
 * the user, so the page shows only what the viewer can see in Jira), the same
 * team rules, the same deterministic scoring and the same decision history.
 * The page and the agent can therefore never disagree.
 *
 * The page is read only. Every change (move issues, comment, release, publish,
 * change the rules) stays in Rovo Chat, behind Rovo's confirmation card.
 */
// makeResolver is a named export of @forge/resolver (CommonJS). The default export is
// mangled by the bundler in an ES module app, so the named one is used.
import { makeResolver } from '@forge/resolver';
import { listVersions, discoverStoryPointFields, fetchVersionIssues, resolveProject, getProjectHistory, UserFacingError } from './jira.js';
import { loadRules, sinceLastDecision } from './index.js';
import { assessReadiness, RULES } from './scoring.js';
import { timeline, snapshotsFor, HISTORY_KEY } from './history.js';

/** At most this many open versions are assessed on the overview (one Jira search each). */
const MAX_VERSIONS_ON_PAGE = 6;

/** The project the page is shown in, from the Forge context (never from the browser). */
function projectKeyFrom(req) {
  const key = req.context?.extension?.project?.key;
  if (!key) throw new UserFacingError('This page must be opened from a Jira project.');
  return key;
}

/** Turns any failure into a message the page can show, instead of a blank page. */
const guarded = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (error) {
    if (error instanceof UserFacingError) return { ok: false, message: error.message };
    console.error('Go/No-Go page failed', error);
    return { ok: false, message: 'Jira could not be reached. Nothing was computed, try again in a moment.' };
  }
};

/** Open versions, soonest release date first; versions without a date last. */
function openVersions(versions) {
  return versions
    .filter((v) => !v.released)
    .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999') || a.name.localeCompare(b.name))
    .slice(0, MAX_VERSIONS_ON_PAGE);
}

/**
 * Overview: every open version of the project with its verdict, score, blockers
 * and the last recorded decision.
 */
const getOverview = guarded(async (req) => {
  const project = await resolveProject(projectKeyFrom(req));
  const { cfg, rules } = await loadRules(project.key);
  const [versions, fieldIds, history] = await Promise.all([
    listVersions(project.key),
    discoverStoryPointFields(),
    getProjectHistory(project.key, HISTORY_KEY),
  ]);
  const open = openVersions(versions);
  const rows = await Promise.all(open.map(async (version) => {
    const issues = await fetchVersionIssues(project.key, version.id, fieldIds);
    const a = assessReadiness(issues, cfg);
    const last = snapshotsFor(history, version.id).slice(-1)[0];
    return {
      id: version.id,
      name: version.name,
      releaseDate: version.releaseDate,
      verdict: a.verdict,
      score: a.score,
      blockers: a.counts.blocker,
      risks: a.findings.length,
      issues: a.stats.issues,
      done: a.stats.done,
      lastDecision: last ? { at: last.at.slice(0, 10), verdict: last.verdict, score: last.score } : null,
    };
  }));
  return {
    ok: true,
    project: { key: project.key, name: project.name },
    rules: { source: rules.source, goThreshold: rules.goThreshold, switchedOff: rules.switchedOff },
    versions: rows,
    hiddenVersions: Math.max(0, versions.filter((v) => !v.released).length - open.length),
  };
});

/**
 * Detail of one version: the verdict and its arithmetic, every risk, what changed
 * since the last decision, and the decision trail.
 */
const getVersion = guarded(async (req) => {
  const project = await resolveProject(projectKeyFrom(req));
  const versionId = String(req.payload?.versionId || '');
  const versions = await listVersions(project.key);
  // The id comes from the browser: accept only a version of this very project.
  const version = versions.find((v) => v.id === versionId);
  if (!version) throw new UserFacingError('This version is not in this project.');
  const { cfg, rules } = await loadRules(project.key);
  const issues = await fetchVersionIssues(project.key, version.id, await discoverStoryPointFields());
  const assessment = assessReadiness(issues, cfg);
  const release = { project, version, issues, rules };
  const { comparison, snapshots } = await sinceLastDecision(release, assessment);
  const urls = Object.fromEntries(issues.map((i) => [i.key, i.url]));
  return {
    ok: true,
    version: { id: version.id, name: version.name, releaseDate: version.releaseDate },
    verdict: assessment.verdict,
    score: assessment.score,
    threshold: assessment.threshold,
    formula: assessment.formula,
    reasons: assessment.reasons,
    stats: assessment.stats,
    findings: assessment.findings.map((f) => ({ key: f.key, url: urls[f.key], summary: f.summary, rule: f.rule, title: RULES[f.rule].title, severity: f.severity, detail: f.detail, weight: cfg.weights[f.rule] })),
    // Readable rule titles for the "since the last decision" lists.
    comparison: comparison && {
      ...comparison,
      newRisks: comparison.newRisks.map((r) => ({ ...r, title: RULES[r.rule]?.title || r.rule })),
      clearedRisks: comparison.clearedRisks.map((r) => ({ ...r, title: RULES[r.rule]?.title || r.rule })),
    },
    trail: timeline(snapshots).reverse(),
    rulesSource: rules.source,
  };
});

/** The functions the page can invoke(), by name. */
export const handler = makeResolver({ getOverview, getVersion });
