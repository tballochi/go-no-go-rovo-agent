/**
 * config.js
 *
 * Team rules for the release gate. Every team has its own conventions: another
 * label for breaking changes, another priority scheme, a stricter threshold.
 * A team can store its rules on the Jira project itself, as a project property
 * (key PROPERTY_KEY), so there is no app storage and no data outside Jira.
 *
 * Jira REST v3 (read in Atlassian's official OpenAPI spec):
 *  - GET /rest/api/3/project/{key}/properties/{propertyKey}   Browse Projects,  scope read:jira-work
 *  - PUT /rest/api/3/project/{key}/properties/{propertyKey}   Administer Projects (or Administer Jira),
 *                                                              scope manage:jira-project, JSON value up to 32,768 chars
 * Both calls are made as the user (jira.js), so only a project admin can change the rules.
 *
 * Everything here is pure: no I/O. resolveConfig() turns whatever is stored
 * (or nothing) into a valid configuration, planConfigChange() decides what a
 * requested change does. Defaults are the rules the app shipped with, so a
 * project without a stored property behaves exactly as before.
 */

/** Jira project property that holds the team's rules. */
export const PROPERTY_KEY = 'go-no-go-rules';

/** Rule ids, in the order they are shown. */
export const RULE_IDS = ['CRITICAL_BUG_OPEN', 'BREAKING_CHANGE_UNDOCUMENTED', 'UNFINISHED_ISSUE', 'MISSING_DESCRIPTION', 'UNESTIMATED'];

/** Blocker rules: their weight can change, but they can never be switched off. Blockers always block. */
export const BLOCKER_RULES = ['CRITICAL_BUG_OPEN', 'BREAKING_CHANGE_UNDOCUMENTED'];
const minWeight = (rule) => (BLOCKER_RULES.includes(rule) ? 1 : 0);

/** The rules the app ships with. Frozen so no caller can change them by accident. */
export const DEFAULT_CONFIG = Object.freeze({
  goThreshold: 80,
  criticalPriorities: Object.freeze(['critique', 'critical', 'highest', 'blocker', 'bloquant', 'très haute']),
  breakingLabels: Object.freeze(['breaking-change', 'breaking']),
  migrationKeyword: 'migration',
  minDescriptionLength: 20,
  weights: Object.freeze({ CRITICAL_BUG_OPEN: 20, BREAKING_CHANGE_UNDOCUMENTED: 20, UNFINISHED_ISSUE: 8, MISSING_DESCRIPTION: 3, UNESTIMATED: 3 }),
});

// Limits that keep a stored configuration sensible (and the property small).
const MAX_LIST = 20;
const MAX_TEXT = 40;
const isInt = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

/** Lower-cased, trimmed, de-duplicated list of short strings. */
function cleanList(list) {
  if (!Array.isArray(list)) return null;
  const out = [...new Set(list.map((x) => String(x).trim().toLowerCase()).filter((x) => x && x.length <= MAX_TEXT))];
  return out.length > 0 && out.length <= MAX_LIST ? out : null;
}

/**
 * Turns a stored value (or undefined) into a full, valid configuration.
 * Invalid fields fall back to the default and are reported, never trusted.
 *
 * @param {unknown} stored The JSON value of the project property, or undefined if there is none.
 * @returns {{ config: object, source: 'default'|'project', warnings: string[] }}
 */
export function resolveConfig(stored) {
  const warnings = [];
  if (stored == null) return { config: cloneDefault(), source: 'default', warnings };
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    return { config: cloneDefault(), source: 'default', warnings: ['The stored rules are not an object; default rules are used.'] };
  }
  const c = cloneDefault();
  if (stored.goThreshold !== undefined) {
    if (isInt(stored.goThreshold, 0, 100)) c.goThreshold = stored.goThreshold;
    else warnings.push('goThreshold must be a whole number from 0 to 100; default kept.');
  }
  for (const field of ['criticalPriorities', 'breakingLabels']) {
    if (stored[field] !== undefined) {
      const list = cleanList(stored[field]);
      if (list) c[field] = list;
      else warnings.push(`${field} must be a list of 1 to ${MAX_LIST} short names; default kept.`);
    }
  }
  if (stored.migrationKeyword !== undefined) {
    const k = String(stored.migrationKeyword).trim().toLowerCase();
    if (/^[\p{L}\p{N} _-]{2,40}$/u.test(k)) c.migrationKeyword = k;
    else warnings.push('migrationKeyword must be 2 to 40 letters, digits, spaces or dashes; default kept.');
  }
  if (stored.minDescriptionLength !== undefined) {
    if (isInt(stored.minDescriptionLength, 0, 500)) c.minDescriptionLength = stored.minDescriptionLength;
    else warnings.push('minDescriptionLength must be a whole number from 0 to 500; default kept.');
  }
  if (stored.weights !== undefined && typeof stored.weights === 'object') {
    for (const [rule, w] of Object.entries(stored.weights)) {
      if (!RULE_IDS.includes(rule)) warnings.push(`Unknown rule ${rule} ignored.`);
      else if (isInt(w, minWeight(rule), 100)) c.weights[rule] = w;
      else warnings.push(`Weight of ${rule} must be a whole number from ${minWeight(rule)} to 100; default kept.`);
    }
  }
  return { config: c, source: 'project', warnings };
}

/** A mutable copy of the defaults. */
export function cloneDefault() {
  return {
    ...DEFAULT_CONFIG,
    criticalPriorities: [...DEFAULT_CONFIG.criticalPriorities],
    breakingLabels: [...DEFAULT_CONFIG.breakingLabels],
    weights: { ...DEFAULT_CONFIG.weights },
  };
}

/** "a, b; c" -> ["a", "b", "c"] (lower-cased). */
const splitList = (text) => String(text || '').split(/[,;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);

/**
 * "UNESTIMATED=0, MISSING_DESCRIPTION = 5" -> { UNESTIMATED: 0, MISSING_DESCRIPTION: 5 }
 * Friendly names are accepted too: "not estimated=0".
 */
export function parseWeights(text) {
  const aliases = {
    'critical bug': 'CRITICAL_BUG_OPEN', 'critical bug still open': 'CRITICAL_BUG_OPEN',
    'breaking change': 'BREAKING_CHANGE_UNDOCUMENTED', 'breaking change without migration notes': 'BREAKING_CHANGE_UNDOCUMENTED',
    'not done': 'UNFINISHED_ISSUE', 'issue not done': 'UNFINISHED_ISSUE', unfinished: 'UNFINISHED_ISSUE',
    'missing description': 'MISSING_DESCRIPTION', 'no description': 'MISSING_DESCRIPTION',
    'not estimated': 'UNESTIMATED', 'no estimate': 'UNESTIMATED', unestimated: 'UNESTIMATED',
  };
  const out = {};
  const errors = [];
  for (const part of String(text || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?)\s*[=:]\s*(\d+)$/);
    if (!m) { errors.push(`Could not read "${part}". Use RULE=weight, for example UNESTIMATED=0.`); continue; }
    const name = m[1].trim();
    const rule = RULE_IDS.includes(name.toUpperCase()) ? name.toUpperCase() : aliases[name.toLowerCase()];
    const w = Number(m[2]);
    if (!rule) errors.push(`Unknown rule "${name}". Known rules: ${RULE_IDS.join(', ')}.`);
    else if (BLOCKER_RULES.includes(rule) && w === 0) errors.push(`${rule} is a blocker rule: it can be re-weighted but never switched off. Blockers always block.`);
    else if (!isInt(w, 0, 100)) errors.push(`Weight for ${rule} must be from 0 to 100.`);
    else out[rule] = w;
  }
  return { weights: out, errors };
}

/**
 * Decides what a requested change does, without writing anything.
 * Inputs come from the model (Rovo action inputs), so every value is validated here.
 *
 * @param {object} current A resolved configuration.
 * @param {object} input { goThreshold?, addBreakingLabels?, removeBreakingLabels?, addCriticalPriorities?,
 *                         removeCriticalPriorities?, migrationKeyword?, weights?, reset? }
 * @returns {{ next: object, changes: string[], errors: string[], reset?: boolean }}
 */
export function planConfigChange(current, input = {}) {
  const errors = [];
  const changes = [];
  if (input.reset === true || String(input.reset).toLowerCase() === 'true') {
    return { next: cloneDefault(), changes: ['Reset to the default rules.'], errors, reset: true };
  }
  const next = {
    ...current,
    criticalPriorities: [...current.criticalPriorities],
    breakingLabels: [...current.breakingLabels],
    weights: { ...current.weights },
  };

  if (input.goThreshold !== undefined && input.goThreshold !== null && input.goThreshold !== '') {
    const t = Number(input.goThreshold);
    if (!isInt(t, 0, 100)) errors.push('The GO threshold must be a whole number from 0 to 100.');
    else if (t !== next.goThreshold) { changes.push(`GO threshold ${next.goThreshold} -> ${t}.`); next.goThreshold = t; }
  }

  const editList = (field, addText, removeText, label) => {
    for (const x of splitList(addText)) {
      if (x.length > MAX_TEXT) errors.push(`"${x}" is too long for a ${label}.`);
      else if (!next[field].includes(x)) { next[field].push(x); changes.push(`Added ${label} "${x}".`); }
    }
    for (const x of splitList(removeText)) {
      if (next[field].includes(x)) { next[field] = next[field].filter((y) => y !== x); changes.push(`Removed ${label} "${x}".`); }
    }
    if (next[field].length === 0) errors.push(`At least one ${label} must remain.`);
    if (next[field].length > MAX_LIST) errors.push(`At most ${MAX_LIST} ${label}s.`);
  };
  editList('breakingLabels', input.addBreakingLabels, input.removeBreakingLabels, 'breaking-change label');
  editList('criticalPriorities', input.addCriticalPriorities, input.removeCriticalPriorities, 'critical priority');

  if (input.migrationKeyword) {
    const k = String(input.migrationKeyword).trim().toLowerCase();
    if (!/^[\p{L}\p{N} _-]{2,40}$/u.test(k)) errors.push('The migration keyword must be 2 to 40 letters, digits, spaces or dashes.');
    else if (k !== next.migrationKeyword) { changes.push(`Migration keyword "${next.migrationKeyword}" -> "${k}".`); next.migrationKeyword = k; }
  }

  if (input.weights) {
    const parsed = parseWeights(input.weights);
    errors.push(...parsed.errors);
    for (const [rule, w] of Object.entries(parsed.weights)) {
      if (next.weights[rule] !== w) {
        changes.push(`${rule} weight ${next.weights[rule]} -> ${w}${w === 0 ? ' (rule switched off)' : ''}.`);
        next.weights[rule] = w;
      }
    }
  }
  return { next, changes, errors };
}

/** Compact description of a configuration, for the agent to quote. */
export function describeConfig(config, source) {
  return {
    source: source === 'project' ? 'Team rules stored on this Jira project' : 'Default rules (nothing stored on this project)',
    goThreshold: config.goThreshold,
    criticalPriorities: config.criticalPriorities,
    breakingLabels: config.breakingLabels,
    migrationKeyword: config.migrationKeyword,
    minDescriptionLength: config.minDescriptionLength,
    weights: config.weights,
    switchedOff: RULE_IDS.filter((r) => config.weights[r] === 0),
  };
}
