/**
 * versions.js
 *
 * Pure helper to match what the user typed ("2.4", "v2.4.0") to a Jira version.
 * Kept apart from jira.js so it can be unit tested without the Forge runtime.
 */

/**
 * Picks a version from what the user typed ("2.4", "v2.4.0", "2.4.0").
 * Pure function so it can be unit tested.
 * Order: exact name, then name starting with the input, then name containing it.
 */
export function matchVersion(versions, versionInput) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/^v(?=\d)/, '');
  const wanted = norm(versionInput);
  if (!wanted) return { version: null, candidates: versions };
  const exact = versions.filter((v) => norm(v.name) === wanted);
  if (exact.length === 1) return { version: exact[0], candidates: exact };
  // "2.4" must match "2.4.0" but not "2.40": require a separator after the prefix.
  const prefix = versions.filter((v) => norm(v.name).startsWith(wanted) && /^($|[.\s-])/.test(norm(v.name).slice(wanted.length)));
  if (prefix.length === 1) return { version: prefix[0], candidates: prefix };
  const contains = versions.filter((v) => norm(v.name).includes(wanted));
  if (contains.length === 1) return { version: contains[0], candidates: contains };
  return { version: null, candidates: prefix.length ? prefix : contains.length ? contains : versions };
}
