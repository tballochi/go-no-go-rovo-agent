/**
 * normalize.js
 *
 * Turns a raw Jira issue (as returned by GET /rest/api/3/search/jql) into a
 * small, flat object that the scoring rules and the release notes can use.
 *
 * Why normalise first?
 *  - The scoring code stays pure and easy to unit test: it never sees Jira's
 *    nested JSON, only plain fields.
 *  - Jira sites differ (language of issue type names, custom field ids for
 *    story points). All of that variability is absorbed here, in one place.
 *
 * This file has no Forge dependency, so it runs the same in the Forge runtime
 * and in `node --test`.
 */

/**
 * Extracts plain text from an Atlassian Document Format (ADF) node.
 * Jira Cloud REST v3 returns rich text fields (like `description`) as ADF,
 * a JSON tree of nodes. We walk the tree and join every `text` node.
 * Block nodes (paragraphs, headings, list items) are separated by newlines.
 *
 * @param {object|null|undefined} node An ADF node, or null when the field is empty.
 * @returns {string} The plain text content ('' when empty).
 */
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node; // defensive: some sites return v2-style strings
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  const children = Array.isArray(node.content) ? node.content.map(adfToText) : [];
  // Block-level nodes get a newline after them so words do not glue together.
  const isBlock = ['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel'].includes(node.type);
  return children.join('') + (isBlock ? '\n' : '');
}

/**
 * Reads the story points of an issue. Sites can have several "story points"
 * custom fields (for example "Story Points" and "Story point estimate"), so we
 * receive the list of candidate field ids and take the first numeric value.
 *
 * @param {object} fields The raw `fields` object of a Jira issue.
 * @param {string[]} storyPointFieldIds Custom field ids discovered on the site.
 * @returns {number|null} The estimate, or null when the issue is not estimated.
 */
export function readStoryPoints(fields, storyPointFieldIds) {
  for (const id of storyPointFieldIds) {
    const value = fields[id];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * Builds the human link to an issue ("https://site/browse/KEY") from the
 * `self` REST URL Jira returns with every issue. Null if `self` is missing.
 */
export function issueUrl(raw) {
  try {
    return `${new URL(raw.self).origin}/browse/${raw.key}`;
  } catch {
    return null;
  }
}

/**
 * Converts one raw Jira issue into the flat shape used everywhere else.
 *
 * @param {object} raw A raw issue: { key, fields: {...} }.
 * @param {string[]} storyPointFieldIds Candidate story point field ids.
 * @returns {{
 *   key: string, summary: string, type: string, isBug: boolean,
 *   hierarchyLevel: number, isSubtask: boolean, status: string,
 *   statusCategory: 'new'|'indeterminate'|'done'|string, priority: string|null,
 *   labels: string[], components: string[], description: string,
 *   storyPoints: number|null
 * }}
 */
export function normalizeIssue(raw, storyPointFieldIds = []) {
  const f = raw.fields || {};
  const typeName = f.issuetype?.name || 'Unknown';
  return {
    key: raw.key,
    // Browse link built from the issue's REST `self` URL, so it is always the right site.
    url: issueUrl(raw),
    summary: f.summary || '',
    type: typeName,
    // Bug detection is by name. "Bogue" covers French sites that rename it.
    isBug: /^(bug|bogue)$/i.test(typeName),
    // hierarchyLevel: 1 = epic, 0 = standard issue, -1 = sub-task. Language independent.
    hierarchyLevel: typeof f.issuetype?.hierarchyLevel === 'number' ? f.issuetype.hierarchyLevel : 0,
    isSubtask: Boolean(f.issuetype?.subtask),
    status: f.status?.name || 'Unknown',
    // statusCategory.key is stable across languages: new, indeterminate, done.
    statusCategory: f.status?.statusCategory?.key || 'new',
    priority: f.priority?.name || null,
    labels: Array.isArray(f.labels) ? f.labels : [],
    components: Array.isArray(f.components) ? f.components.map((c) => c.name) : [],
    description: adfToText(f.description).trim(),
    storyPoints: readStoryPoints(f, storyPointFieldIds),
  };
}
