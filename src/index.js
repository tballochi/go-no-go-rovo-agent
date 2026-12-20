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
 * Team rules: every assessment uses the rules stored on the Jira project
 * (config.js, a project property), or the default rules when there are none.
 * The rules used are returned with every answer, so the agent can say so.
 *
 * Five actions write, and each one does exactly one kind of change:
 *  - updateGateRules         stores the team's rules on the project  (UPDATE)
 *  - moveIssuesOutOfRelease  takes named issues out of a version     (UPDATE)
 *  - commentOnBlockers       explains the block on each blocker      (CREATE)
 *  - releaseVersion          marks a GO version released in Jira     (UPDATE)
 *  - publishDecisionRecord   creates one Confluence page             (CREATE)
 * Memory between decisions: publishing a record and releasing a version also
 * keep a small snapshot of the gate on the project (history.js), so the next
 * assessment can say what changed since the last decision.
 *
 * Their actionVerb is not GET, so Rovo asks the user to confirm before they
 * run (observed on a live site on 2026-12-18): a human approves every write.
 * What is written is decided by the pure functions in plans.js, never by the model.
 */
import { loadRelease, resolveProject, UserFacingError, editIssue, addComment, markVersionReleased, getProjectRules, setProjectRules, deleteProjectRules, getProjectHistory, setProjectHistory } from './jira.js';
import { HISTORY_KEY, buildSnapshot, appendSnapshot, snapshotsFor, compareWithSnapshot, timeline } from './history.js';
import { PROPERTY_KEY, resolveConfig, planConfigChange, describeConfig } from './config.js';
import { matchVersion } from './versions.js';
import { planMoveOut, fixVersionUpdate, pickTargetVersion, releaseGuard, planBlockerComments, isoDate } from './plans.js';
import { assessReadiness, simulateDescope, RULES } from './scoring.js';
import { buildReleaseNotes, buildEndUserNotes } from './notes.js';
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

/** The team's rules for a project: stored on the project, or the defaults. */
export async function loadRules(projectKey) {
  const { config, source, warnings } = resolveConfig(await getProjectRules(projectKey, PROPERTY_KEY));
  return { cfg: config, rules: describeConfig(config, source), ruleWarnings: warnings };
}

/** loadRelease + the team's rules: what every assessment needs. */
async function loadGate(payload) {
  const release = await loadRelease(projectFrom(payload), payload.version);
  return { ...release, ...(await loadRules(release.project.key)) };
}

/**
 * Keeps a snapshot of this decision in the project's history (history.js).
 * Called only from confirmed actions (publish, release). A failure here never
 * undoes or hides the decision itself: it is reported next to it.
 */
async function rememberDecision(release, assessment, event, pageUrl) {
  try {
    const stored = await getProjectHistory(release.project.key, HISTORY_KEY);
    const snapshot = buildSnapshot({ assessment, issues: release.issues, rulesSource: release.rules.source.startsWith('Default') ? 'default' : 'project', at: new Date(), event, pageUrl });
    const by = await setProjectHistory(release.project.key, HISTORY_KEY, appendSnapshot(stored, release.version, snapshot));
    return { stored: true, by };
  } catch (error) {
    console.error('Go/No-Go could not store the decision history', error);
    return { stored: false, reason: error instanceof UserFacingError ? error.message : 'Jira did not accept the history update.' };
  }
}

/** 'default' or 'project', the form stored in snapshots. */
const sourceOf = (rules) => (rules.source.startsWith('Default') ? 'default' : 'project');

/** Live comparison with the last recorded decision of this version, or null when there is none. */
export async function sinceLastDecision(release, assessment) {
  const snapshots = snapshotsFor(await getProjectHistory(release.project.key, HISTORY_KEY), release.version.id);
  if (snapshots.length === 0) return { comparison: null, snapshots };
  return { comparison: compareWithSnapshot(snapshots[snapshots.length - 1], assessment, release.issues, sourceOf(release.rules)), snapshots };
}

/** Header shared by every answer: what was read, and with which rules, so the agent can cite it. */
const header = ({ project, version, issues, rules, ruleWarnings }) => ({
  ok: true,
  project: { key: project.key, name: project.name },
  version: { name: version.name, released: version.released, releaseDate: version.releaseDate },
  issueCount: issues.length,
  rulesUsed: rules ? { source: rules.source, goThreshold: rules.goThreshold, switchedOff: rules.switchedOff } : undefined,
  ...(ruleWarnings && ruleWarnings.length ? { ruleWarnings } : {}),
});

const rulebook = (cfg) => Object.entries(RULES).map(([id, r]) => ({ id, severity: r.severity, weight: cfg.weights[id], title: r.title, explain: r.explain }));
const scoringRule = (cfg) => `score = max(0, 100 - sum of rule weights). GO requires zero blockers and score >= ${cfg.goThreshold}. Blockers always block.`;

/** Action 1: the raw facts of a release, compact. */
export const getReleaseIssues = safe(async (payload) => {
  const release = await loadGate(payload);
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
  const release = await loadGate(payload);
  const descope = parseKeys(payload.descope);
  if (descope.length > 0) {
    const sim = simulateDescope(release.issues, descope, release.cfg);
    return {
      ...header(release),
      mode: 'SIMULATION: nothing was changed in Jira',
      excluded: sim.excluded,
      notInRelease: sim.notInRelease,
      before: sim.baseline,
      after: { verdict: sim.simulated.verdict, score: sim.simulated.score, formula: sim.simulated.formula, reasons: sim.simulated.reasons },
      delta: sim.delta,
      remainingFindings: sim.simulated.findings,
      scoring: scoringRule(release.cfg),
    };
  }
  const assessment = assessReadiness(release.issues, release.cfg);
  // Memory: a short "since the last decision" line, when one was recorded.
  const { comparison } = await sinceLastDecision(release, assessment);
  const memory = comparison
    ? { since: comparison.since, before: comparison.before, delta: comparison.delta, newRisks: comparison.newRisks.length, clearedRisks: comparison.clearedRisks.length }
    : null;
  return { ...header(release), mode: 'LIVE', ...assessment, sinceLastDecision: memory, rulebook: rulebook(release.cfg), scoring: scoringRule(release.cfg) };
});

/** True when the user asked for notes for the people who use the product. */
export const isEndUserAudience = (text) => /end[\s-]?users?|customers?|users|public|app ?store|what'?s new/i.test(String(text || ''));

/**
 * Action 3: the release notes draft, with the verdict attached as a warning.
 * audience "stakeholders" (default): by theme, with Jira keys, breaking changes and what is not shipped.
 * audience "end users": "What's new", plain language, no keys; what was left out comes back to the PO.
 */
export const draftReleaseNotes = safe(async (payload) => {
  const release = await loadGate(payload);
  const assessment = assessReadiness(release.issues, release.cfg);
  if (isEndUserAudience(payload.audience)) {
    const notes = buildEndUserNotes(release.version.name, release.issues, release.cfg);
    return {
      ...header(release),
      audience: 'end users',
      verdict: assessment.verdict,
      score: assessment.score,
      blockers: assessment.findings.filter((f) => f.severity === 'blocker').map((f) => ({ key: f.key, rule: f.rule })),
      notes: { markdown: notes.markdown, included: notes.included, leftOut: notes.leftOut },
    };
  }
  const notes = buildReleaseNotes(release.version.name, release.issues, release.cfg);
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
  const release = await loadGate(payload);
  // The accountId comes from the Forge context, never from the inputs (inputs are model-controlled).
  const accountId = payload.context?.accountId;
  const space = await resolveSpaceForUser(payload.space, accountId);
  const assessment = assessReadiness(release.issues, release.cfg);
  const notes = buildReleaseNotes(release.version.name, release.issues, release.cfg);
  const issueUrls = Object.fromEntries(release.issues.map((i) => [i.key, i.url]));
  const record = buildDecisionRecord({
    project: release.project, version: release.version, assessment, notes, issueUrls, generatedAt: new Date(), rules: release.rules,
  });

  const page = await createPage(space, record.title, record.storage);
  const history = await rememberDecision(release, assessment, 'record', page.url);
  return { ok: true, published: true, space: space.key, page, verdict: assessment.verdict, score: assessment.score, history };
});

/** Short live assessment, returned after every Jira write so the agent shows the new state. */
const liveSummary = (issues, cfg) => {
  const a = assessReadiness(issues, cfg);
  return { verdict: a.verdict, score: a.score, formula: a.formula, blockers: a.findings.filter((f) => f.severity === 'blocker').map((f) => ({ key: f.key, rule: f.rule, detail: f.detail })) };
};

/**
 * Action 5: really move issues out of a release (the "apply" step after a simulation).
 * Runs only after the user confirmed Rovo's card (actionVerb UPDATE).
 * Each issue is edited separately, so one refusal does not hide the others.
 */
export const moveIssuesOutOfRelease = safe(async (payload) => {
  const release = await loadGate(payload);
  const keys = parseKeys(payload.keys);
  if (keys.length === 0) throw new UserFacingError('Which Jira keys should I move out of the release? For example "ORB-2, ORB-5".');

  const picked = pickTargetVersion(release.versions, release.version, payload.targetVersion, matchVersion);
  if (picked.error) throw new UserFacingError(picked.error, { availableVersions: picked.availableVersions });

  const before = liveSummary(release.issues, release.cfg);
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
    after: liveSummary(remaining, release.cfg),
  };
});

/**
 * Action 6: post one factual comment on each blocking issue, so the owners know
 * what blocks the release and how to clear it. actionVerb CREATE (confirmation card).
 */
export const commentOnBlockers = safe(async (payload) => {
  const release = await loadGate(payload);
  const plan = planBlockerComments(release.version.name, release.issues, release.cfg);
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
  const release = await loadGate(payload);
  const guard = releaseGuard(release.version, release.issues, release.cfg);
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
  const history = await rememberDecision(release, guard.assessment, 'release');
  return {
    history,
    ...header(release),
    mode: 'APPLIED: version released in Jira',
    released: true,
    version,
    verdict: guard.assessment.verdict,
    score: guard.assessment.score,
    formula: guard.assessment.formula,
  };
});

/**
 * Action 8: show the gate rules a project uses (team rules or defaults). Read only.
 */
export const getGateRules = safe(async (payload) => {
  const project = await resolveProject(projectFrom(payload));
  const { rules, ruleWarnings } = await loadRules(project.key);
  return {
    ok: true,
    project: { key: project.key, name: project.name },
    rules,
    ruleWarnings,
    rulebook: Object.entries(RULES).map(([id, r]) => ({ id, severity: r.severity, weight: rules.weights[id], title: r.title })),
    note: 'Blocker rules can be re-weighted but never switched off. Changing the rules needs the Administer Projects permission in Jira.',
  };
});

/**
 * Action 9: change the team's gate rules, stored on the Jira project as a project property.
 * actionVerb UPDATE (confirmation card). Written as the user: Jira only accepts it from a
 * project admin. What changes is decided by config.planConfigChange, never by the model.
 * If a version is given, it is re-assessed with the old and the new rules.
 */
export const updateGateRules = safe(async (payload) => {
  const project = await resolveProject(projectFrom(payload));
  const current = await loadRules(project.key);
  const plan = planConfigChange(current.cfg, payload);
  if (plan.errors.length > 0) {
    return { ok: false, project: { key: project.key }, changed: false, errors: plan.errors, message: 'Nothing was changed in Jira.' };
  }
  if (plan.reset) {
    if (current.rules.source.startsWith('Default')) {
      return { ok: true, project: { key: project.key }, changed: false, message: 'This project already uses the default rules. Nothing was changed.', rules: current.rules };
    }
    await deleteProjectRules(project.key, PROPERTY_KEY);
    return { ok: true, project: { key: project.key, name: project.name }, mode: 'APPLIED: team rules removed, default rules apply', changed: true, changes: plan.changes, rules: describeConfig(plan.next, 'default') };
  }
  if (plan.changes.length === 0) {
    return { ok: true, project: { key: project.key }, changed: false, message: 'These are already the rules. Nothing was changed.', rules: current.rules };
  }
  await setProjectRules(project.key, PROPERTY_KEY, plan.next);
  const answer = {
    ok: true,
    project: { key: project.key, name: project.name },
    mode: 'APPLIED: team rules stored on the Jira project',
    changed: true,
    changes: plan.changes,
    rules: describeConfig(plan.next, 'project'),
  };
  if (payload.version) {
    const release = await loadRelease(project.key, payload.version);
    const before = assessReadiness(release.issues, current.cfg);
    const after = assessReadiness(release.issues, plan.next);
    answer.reassessed = {
      version: release.version.name,
      before: { verdict: before.verdict, score: before.score, formula: before.formula },
      after: { verdict: after.verdict, score: after.score, formula: after.formula },
    };
  }
  return answer;
});

/**
 * Action 10: what changed since the last recorded decision on this version. Read only.
 * Compares the live release with the last snapshot (history.js), and lists the decision trail.
 */
export const compareWithLastDecision = safe(async (payload) => {
  const release = await loadGate(payload);
  const assessment = assessReadiness(release.issues, release.cfg);
  const { comparison, snapshots } = await sinceLastDecision(release, assessment);
  if (!comparison) {
    return {
      ...header(release),
      hasHistory: false,
      now: { verdict: assessment.verdict, score: assessment.score },
      message: `No decision has been recorded for ${release.version.name} yet. Publishing a decision record (or releasing the version) starts the history.`,
    };
  }
  return { ...header(release), hasHistory: true, ...comparison, now: { verdict: assessment.verdict, score: assessment.score, formula: assessment.formula }, trail: timeline(snapshots) };
});
