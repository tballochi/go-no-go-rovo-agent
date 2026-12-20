/**
 * history.js
 *
 * The gate's memory between two decisions.
 *
 * Each time a decision is recorded (a decision record published in Confluence,
 * or a version released), a small snapshot of the gate is kept on the Jira
 * project, as the project property "go-no-go-history". Nothing is stored
 * outside Jira and no personal data is kept: only keys, rule ids and numbers.
 *
 * Later, "what changed since the last decision?" compares the live release with
 * the last snapshot: score and verdict before and after, risks that appeared,
 * risks that were cleared, issues added to or removed from the version, and
 * whether the team's rules changed in between.
 *
 * Pure functions only (no Forge import), so everything here is unit tested.
 */

/** Project property key for the history (team rules use "go-no-go-rules"). */
export const HISTORY_KEY = 'go-no-go-history';

/** Limits, so the property stays far below Jira's 32,768 character maximum. */
export const MAX_SNAPSHOTS_PER_VERSION = 8;
export const MAX_VERSIONS = 12;
export const MAX_PROPERTY_CHARS = 30000;

/** One finding as a stable, compact id: "ORB-1|CRITICAL_BUG_OPEN". */
const findingId = (f) => `${f.key}|${f.rule}`;

/**
 * Builds the snapshot of one decision.
 * @param {object} args
 * @param {object} args.assessment   result of scoring.assessReadiness
 * @param {object[]} args.issues     the normalised issues of the version
 * @param {string} args.rulesSource  'default' or 'project'
 * @param {Date} args.at             when the decision was recorded
 * @param {'record'|'release'} args.event what recorded it
 * @param {string} [args.pageUrl]    the Confluence page, for a record
 */
export function buildSnapshot({ assessment, issues, rulesSource, at, event, pageUrl }) {
  return {
    at: at.toISOString(),
    event,
    verdict: assessment.verdict,
    score: assessment.score,
    threshold: assessment.threshold,
    rules: rulesSource,
    issues: issues.map((i) => i.key).sort(),
    findings: assessment.findings.map(findingId).sort(),
    ...(pageUrl ? { pageUrl } : {}),
  };
}

/** Returns a well-formed history object, whatever was stored (or nothing). */
export function normalizeHistory(stored) {
  const versions = stored && typeof stored === 'object' && stored.versions && typeof stored.versions === 'object' ? stored.versions : {};
  const clean = {};
  for (const [id, entry] of Object.entries(versions)) {
    if (!entry || !Array.isArray(entry.snapshots)) continue;
    const snapshots = entry.snapshots.filter((s) => s && typeof s.at === 'string' && typeof s.score === 'number' && Array.isArray(s.findings) && Array.isArray(s.issues));
    if (snapshots.length) clean[String(id)] = { name: String(entry.name || id), snapshots };
  }
  return { versions: clean };
}

/**
 * Adds a snapshot for a version and enforces the limits:
 * at most MAX_SNAPSHOTS_PER_VERSION per version (oldest dropped), at most
 * MAX_VERSIONS versions (least recently decided dropped), and a total size
 * below MAX_PROPERTY_CHARS. Returns a new object, the input is not changed.
 */
export function appendSnapshot(stored, version, snapshot) {
  const history = normalizeHistory(stored);
  const id = String(version.id);
  const entry = history.versions[id] || { name: version.name, snapshots: [] };
  const snapshots = [...entry.snapshots, snapshot].slice(-MAX_SNAPSHOTS_PER_VERSION);
  const versions = { ...history.versions, [id]: { name: version.name, snapshots } };

  // Keep the most recently decided versions.
  const lastAt = (e) => e.snapshots[e.snapshots.length - 1].at;
  let ids = Object.keys(versions).sort((a, b) => lastAt(versions[b]).localeCompare(lastAt(versions[a]))).slice(0, MAX_VERSIONS);
  let next = { versions: Object.fromEntries(ids.map((k) => [k, versions[k]])) };

  // Size guard: drop the oldest snapshots of the other versions first, then of this one.
  while (JSON.stringify(next).length > MAX_PROPERTY_CHARS) {
    const victim = ids.filter((k) => k !== id).pop();
    if (victim) {
      ids = ids.filter((k) => k !== victim);
      delete next.versions[victim];
    } else if (next.versions[id].snapshots.length > 1) {
      next.versions[id].snapshots = next.versions[id].snapshots.slice(1);
    } else {
      break;
    }
  }
  return next;
}

/** The snapshots of one version, oldest first (empty list when none). */
export function snapshotsFor(stored, versionId) {
  const history = normalizeHistory(stored);
  return history.versions[String(versionId)]?.snapshots || [];
}

/** "2026-12-18T10:55:33.000Z" -> "2026-12-18 10:55 UTC" */
export const shortTime = (iso) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/**
 * Compares the live release with a snapshot.
 * @param {object} snapshot  from buildSnapshot
 * @param {object} assessment live result of assessReadiness
 * @param {object[]} issues   live normalised issues
 * @param {string} rulesSource 'default' or 'project'
 */
export function compareWithSnapshot(snapshot, assessment, issues, rulesSource) {
  const nowFindings = new Map(assessment.findings.map((f) => [findingId(f), f]));
  const thenFindings = new Set(snapshot.findings);
  const nowIssues = new Set(issues.map((i) => i.key));
  const thenIssues = new Set(snapshot.issues);

  const split = (id) => {
    const [key, rule] = id.split('|');
    return { key, rule };
  };
  const newRisks = [...nowFindings.keys()].filter((id) => !thenFindings.has(id)).sort()
    .map((id) => {
      const f = nowFindings.get(id);
      return { key: f.key, rule: f.rule, severity: f.severity, detail: f.detail };
    });
  const clearedRisks = [...thenFindings].filter((id) => !nowFindings.has(id)).sort().map(split)
    // A risk can also disappear because its issue left the version: say which.
    .map((r) => ({ ...r, how: nowIssues.has(r.key) ? 'fixed in Jira' : 'issue no longer in the version' }));

  const rulesChanged = [];
  if (snapshot.threshold !== assessment.threshold) rulesChanged.push(`GO threshold ${snapshot.threshold} -> ${assessment.threshold}`);
  if (snapshot.rules !== rulesSource) rulesChanged.push(`rules ${snapshot.rules === 'project' ? 'team' : 'default'} -> ${rulesSource === 'project' ? 'team' : 'default'}`);

  const delta = assessment.score - snapshot.score;
  const unchanged = delta === 0 && snapshot.verdict === assessment.verdict && newRisks.length === 0 && clearedRisks.length === 0
    && [...nowIssues].every((k) => thenIssues.has(k)) && [...thenIssues].every((k) => nowIssues.has(k));

  return {
    since: shortTime(snapshot.at),
    sinceEvent: snapshot.event === 'release' ? 'version released' : 'decision record published',
    ...(snapshot.pageUrl ? { lastRecordUrl: snapshot.pageUrl } : {}),
    before: { verdict: snapshot.verdict, score: snapshot.score },
    after: { verdict: assessment.verdict, score: assessment.score },
    delta,
    verdictChanged: snapshot.verdict !== assessment.verdict,
    newRisks,
    clearedRisks,
    issuesAdded: [...nowIssues].filter((k) => !thenIssues.has(k)).sort(),
    issuesRemoved: [...thenIssues].filter((k) => !nowIssues.has(k)).sort(),
    rulesChanged,
    unchanged,
  };
}

/** One short line for the trail: "2026-12-18 10:55 UTC  NO-GO 20  (decision record published)". */
export function timeline(snapshots) {
  return snapshots.map((s) => ({ at: shortTime(s.at), event: s.event, verdict: s.verdict, score: s.score, risks: s.findings.length, ...(s.pageUrl ? { pageUrl: s.pageUrl } : {}) }));
}
