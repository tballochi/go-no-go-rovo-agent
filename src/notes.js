/**
 * notes.js
 *
 * Builds a release notes draft from normalised issues, deterministically.
 * The text of each line comes from the Jira issue itself (summary, migration
 * paragraph). Nothing is invented: the agent may rephrase the tone, but the
 * list of items and their keys come from here.
 *
 * Structure (Markdown, pastes cleanly into Confluence):
 *   # Release notes: <version>
 *   ## Breaking changes      (first, because stakeholders must act on them)
 *   ## <Theme>               (one section per Jira component, "General" if none)
 *      - New: ...  (stories)  / Improved: ... (tasks) / Fixed: ... (bugs)
 *   ## Not shipped in this release   (issues assigned but not done)
 */
import { isBreaking, isDone, hasMigrationNotes } from './scoring.js';

const DEFAULT_THEME = 'General';

/** Picks the line prefix from the issue type. */
function kindOf(issue) {
  if (issue.isBug) return 'Fixed';
  if (/^(story|récit)$/i.test(issue.type)) return 'New';
  return 'Improved';
}

/** Returns the first paragraph of the description that mentions "Migration". */
export function migrationParagraph(issue) {
  const line = issue.description.split('\n').find((l) => /\bmigration\b/i.test(l));
  return line ? line.trim() : null;
}

/**
 * @param {string} versionName The Jira version name, e.g. "2.4.0".
 * @param {ReturnType<import('./normalize.js').normalizeIssue>[]} issues
 * @returns {{ markdown: string, shipped: number, excluded: string[], themes: string[] }}
 */
export function buildReleaseNotes(versionName, issues) {
  // Sort by key number first so the output never depends on the order Jira returns.
  const keyNumber = (key) => Number(String(key).split('-').pop()) || 0;
  const sorted = [...issues].sort((a, b) => keyNumber(a.key) - keyNumber(b.key));
  const shipped = sorted.filter(isDone);
  const notShipped = sorted.filter((i) => !isDone(i));
  const lines = [`# Release notes: ${versionName}`, ''];

  // 1. Breaking changes, shipped ones only.
  const breaking = shipped.filter(isBreaking);
  if (breaking.length > 0) {
    lines.push('## Breaking changes', '');
    for (const issue of breaking) {
      const migration = hasMigrationNotes(issue) ? migrationParagraph(issue) : null;
      lines.push(`- ${issue.summary} (${issue.key})`);
      lines.push(migration ? `  - ${migration}` : '  - Migration notes missing in Jira: add them before publishing.');
    }
    lines.push('');
  }

  // 2. One section per theme (Jira component), sorted alphabetically for stable output.
  const byTheme = new Map();
  for (const issue of shipped.filter((i) => !isBreaking(i))) {
    const theme = issue.components[0] || DEFAULT_THEME;
    if (!byTheme.has(theme)) byTheme.set(theme, []);
    byTheme.get(theme).push(issue);
  }
  const themes = [...byTheme.keys()].sort((a, b) => a.localeCompare(b));
  const kindRank = { New: 0, Improved: 1, Fixed: 2 };
  for (const theme of themes) {
    lines.push(`## ${theme}`, '');
    const items = byTheme.get(theme).sort((a, b) => kindRank[kindOf(a)] - kindRank[kindOf(b)]);
    for (const issue of items) lines.push(`- ${kindOf(issue)}: ${issue.summary} (${issue.key})`);
    lines.push('');
  }

  // 3. Transparency: what is assigned to the version but did not ship.
  if (notShipped.length > 0) {
    lines.push('## Not shipped in this release', '');
    for (const issue of notShipped) lines.push(`- ${issue.summary} (${issue.key}, status ${issue.status})`);
    lines.push('');
  }

  return {
    markdown: lines.join('\n').trimEnd() + '\n',
    shipped: shipped.length,
    excluded: notShipped.map((i) => i.key),
    themes,
  };
}
