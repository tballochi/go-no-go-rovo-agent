/**
 * record.js
 *
 * Renders the Go/No-Go decision record: the Confluence page a PO shares with
 * stakeholders. It contains the verdict, the score arithmetic, every risk with
 * a link to its Jira issue, and the release notes draft.
 *
 * Output is Confluence "storage format" (XHTML with ac: macros), which the
 * Confluence REST API v2 accepts with body.representation = "storage".
 *
 * Pure function: same input, same page. Every value coming from Jira is
 * XML-escaped, because a summary like "a < b & c" would otherwise break the page.
 */

/** Escapes text for safe inclusion in XHTML. */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Confluence status lozenge (the coloured GO / NO-GO badge). */
function lozenge(title, colour) {
  return `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${esc(title)}</ac:parameter></ac:structured-macro>`;
}

/** Link to the Jira issue when we know its URL, plain key otherwise. */
function keyLink(key, url) {
  return url ? `<a href="${esc(url)}">${esc(key)}</a>` : esc(key);
}

const SEVERITY_COLOUR = { blocker: 'Red', major: 'Yellow', minor: 'Grey' };

/**
 * Page title, unique per publication (Confluence refuses duplicate titles in a space).
 * Example: "Go/No-Go ORB 2.4.0: NO-GO (20/100), 2026-12-18 10:42:05 UTC"
 */
export function recordTitle({ projectKey, versionName, verdict, score, generatedAt }) {
  const stamp = generatedAt.toISOString().replace('T', ' ').slice(0, 19);
  return `Go/No-Go ${projectKey} ${versionName}: ${verdict} (${score}/100), ${stamp} UTC`;
}

/**
 * @param {{
 *   project: { key: string, name: string },
 *   version: { name: string },
 *   assessment: ReturnType<import('./scoring.js').assessReadiness>,
 *   notes: ReturnType<import('./notes.js').buildReleaseNotes>,
 *   issueUrls: Record<string, string|null>,
 *   generatedAt: Date,
 *   rules?: { source: string, goThreshold: number, breakingLabels: string[], criticalPriorities: string[], switchedOff: string[] },
 * }} input
 * @returns {{ title: string, storage: string }}
 */
export function buildDecisionRecord({ project, version, assessment, notes, issueUrls, generatedAt, rules }) {
  const a = assessment;
  const isGo = a.verdict === 'GO';
  const parts = [];

  // 1. Verdict banner.
  parts.push(
    `<ac:structured-macro ac:name="${isGo ? 'tip' : 'warning'}"><ac:rich-text-body>`
      + `<p><strong>Verdict: </strong>${lozenge(a.verdict, isGo ? 'Green' : 'Red')} `
      + `<strong>Score: ${a.score}/100</strong> (GO needs 0 blockers and at least ${a.threshold})</p>`
      + `<p>${a.reasons.map(esc).join(' ')}</p>`
      + `</ac:rich-text-body></ac:structured-macro>`,
  );

  // 2. Facts read.
  parts.push(
    `<p>Release <strong>${esc(version.name)}</strong> of <strong>${esc(project.name)} (${esc(project.key)})</strong>. `
      + `${a.stats.issues} issues, ${a.stats.done} done, ${a.stats.pointsDone}/${a.stats.pointsTotal} story points done.</p>`,
  );

  // 3. Score arithmetic.
  parts.push('<h2>How the score is computed</h2>');
  parts.push(`<p><code>${esc(a.formula)}</code></p>`);
  parts.push('<p>Fixed rules, no AI in the computation: the same Jira data always gives the same score.</p>');
  // The rules used are part of the record: a decision can only be defended with them.
  if (rules) {
    parts.push(`<p><strong>Rules used:</strong> ${esc(rules.source)}. GO threshold ${rules.goThreshold}. `
      + `Breaking-change labels: ${esc(rules.breakingLabels.join(', '))}. Critical priorities: ${esc(rules.criticalPriorities.join(', '))}.`
      + `${rules.switchedOff.length ? ` Rules switched off: ${esc(rules.switchedOff.join(', '))}.` : ''}</p>`);
  }

  // 4. Risks table.
  parts.push('<h2>Risks</h2>');
  if (a.findings.length === 0) {
    parts.push('<p>No risk found by the rules.</p>');
  } else {
    const rows = a.findings.map((f) =>
      `<tr><td>${lozenge(f.severity.toUpperCase(), SEVERITY_COLOUR[f.severity])}</td>`
        + `<td>${keyLink(f.key, issueUrls[f.key])}</td>`
        + `<td>${esc(f.summary)}</td>`
        + `<td>${esc(f.detail)}</td></tr>`);
    parts.push(
      '<table><tbody><tr><th>Severity</th><th>Issue</th><th>Summary</th><th>Why</th></tr>'
        + rows.join('') + '</tbody></table>',
    );
  }

  // 5. Release notes draft, same sections as in the chat.
  parts.push('<h2>Release notes draft</h2>');
  if (!isGo) parts.push('<p><em>Draft only: the release is NO-GO at the time of this record.</em></p>');
  for (const section of notes.sections) {
    parts.push(`<h3>${esc(section.title)}</h3><ul>`);
    for (const it of section.items) {
      const prefix = it.prefix ? `<strong>${esc(it.prefix)}:</strong> ` : '';
      const note = it.note ? (section.kind === 'notShipped' ? `, ${esc(it.note)}` : `<br />${esc(it.note)}`) : '';
      const ref = section.kind === 'notShipped' ? ` (${keyLink(it.key, issueUrls[it.key])}${note})` : ` (${keyLink(it.key, issueUrls[it.key])})${note}`;
      parts.push(`<li>${prefix}${esc(it.text)}${ref}</li>`);
    }
    parts.push('</ul>');
  }

  parts.push(`<p><em>Generated by the Go/No-Go Rovo agent on ${esc(generatedAt.toISOString())} from live Jira data.</em></p>`);

  return {
    title: recordTitle({ projectKey: project.key, versionName: version.name, verdict: a.verdict, score: a.score, generatedAt }),
    storage: parts.join('\n'),
  };
}
