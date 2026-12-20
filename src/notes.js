/**
 * notes.js
 *
 * Builds a release notes draft from normalised issues, deterministically.
 * The text of each line comes from the Jira issue itself (summary, migration
 * paragraph). Nothing is invented: the agent may rephrase the tone, but the
 * list of items and their keys come from here.
 *
 * The notes are first built as plain data (`sections`), then rendered:
 *  - as Markdown for the chat (here),
 *  - as Confluence storage format for the decision record page (record.js).
 * One structure, two renderings: both always contain exactly the same items.
 *
 * Section order:
 *   Breaking changes      (first, because stakeholders must act on them)
 *   <Theme>...            (one per Jira component, "General" if none, A to Z)
 *   Not shipped in this release   (issues assigned but not done)
 */
import { isBreaking, isDone, hasMigrationNotes } from './scoring.js';
import { DEFAULT_CONFIG } from './config.js';

const DEFAULT_THEME = 'General';
export const MISSING_MIGRATION = 'Migration notes missing in Jira: add them before publishing.';

/** Picks the line prefix from the issue type. */
function kindOf(issue) {
  if (issue.isBug) return 'Fixed';
  if (/^(story|récit)$/i.test(issue.type)) return 'New';
  return 'Improved';
}

/** Returns the first paragraph of the description that mentions "Migration". */
export function migrationParagraph(issue, cfg = DEFAULT_CONFIG) {
  const line = issue.description.split('\n').find((l) => hasMigrationNotes({ description: l }, cfg));
  return line ? line.trim() : null;
}

const keyNumber = (key) => Number(String(key).split('-').pop()) || 0;

/**
 * @param {object[]} issues Normalised issues.
 * @returns {{ kind: 'breaking'|'theme'|'notShipped', title: string,
 *   items: { key: string, url: string|null, text: string, prefix: string|null, note: string|null }[] }[]}
 */
export function buildNoteSections(issues, cfg = DEFAULT_CONFIG) {
  // Sort by key number first so the output never depends on the order Jira returns.
  const sorted = [...issues].sort((a, b) => keyNumber(a.key) - keyNumber(b.key));
  const shipped = sorted.filter(isDone);
  const notShipped = sorted.filter((i) => !isDone(i));
  const item = (issue, prefix, note) => ({ key: issue.key, url: issue.url || null, text: issue.summary, prefix, note });
  const sections = [];

  const breaking = shipped.filter((i) => isBreaking(i, cfg));
  if (breaking.length > 0) {
    sections.push({
      kind: 'breaking',
      title: 'Breaking changes',
      items: breaking.map((i) => item(i, null, hasMigrationNotes(i, cfg) ? migrationParagraph(i, cfg) : MISSING_MIGRATION)),
    });
  }

  const byTheme = new Map();
  for (const issue of shipped.filter((i) => !isBreaking(i, cfg))) {
    const theme = issue.components[0] || DEFAULT_THEME;
    if (!byTheme.has(theme)) byTheme.set(theme, []);
    byTheme.get(theme).push(issue);
  }
  const kindRank = { New: 0, Improved: 1, Fixed: 2 };
  for (const theme of [...byTheme.keys()].sort((a, b) => a.localeCompare(b))) {
    const items = byTheme.get(theme)
      .sort((a, b) => kindRank[kindOf(a)] - kindRank[kindOf(b)] || keyNumber(a.key) - keyNumber(b.key))
      .map((i) => item(i, kindOf(i), null));
    sections.push({ kind: 'theme', title: theme, items });
  }

  if (notShipped.length > 0) {
    sections.push({
      kind: 'notShipped',
      title: 'Not shipped in this release',
      items: notShipped.map((i) => item(i, null, `status ${i.status}`)),
    });
  }
  return sections;
}

/** Renders the sections as Markdown (for the chat answer). */
export function renderMarkdown(versionName, sections) {
  const lines = [`# Release notes: ${versionName}`, ''];
  for (const section of sections) {
    lines.push(`## ${section.title}`, '');
    for (const it of section.items) {
      if (section.kind === 'notShipped') {
        lines.push(`- ${it.text} (${it.key}, ${it.note})`);
      } else {
        lines.push(`- ${it.prefix ? `${it.prefix}: ` : ''}${it.text} (${it.key})`);
        if (it.note) lines.push(`  - ${it.note}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * @param {string} versionName The Jira version name, e.g. "2.4.0".
 * @param {object[]} issues Normalised issues.
 * @returns {{ markdown: string, sections: object[], shipped: number, excluded: string[], themes: string[] }}
 */
export function buildReleaseNotes(versionName, issues, cfg = DEFAULT_CONFIG) {
  const sections = buildNoteSections(issues, cfg);
  const notShipped = sections.find((s) => s.kind === 'notShipped');
  return {
    markdown: renderMarkdown(versionName, sections),
    sections,
    shipped: issues.filter(isDone).length,
    excluded: notShipped ? notShipped.items.map((i) => i.key) : [],
    themes: sections.filter((s) => s.kind === 'theme').map((s) => s.title),
  };
}
