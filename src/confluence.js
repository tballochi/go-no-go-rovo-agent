/**
 * confluence.js
 *
 * The only file that writes anything, and it writes exactly one thing: a new
 * Confluence page holding the decision record, when the user has confirmed.
 *
 * Calls are made with `api.asUser()`: Confluence checks that the person in the
 * chat may create pages in the chosen space. Nothing is edited or deleted.
 *
 * Endpoints (verified on a live Confluence Cloud site on 2026-12-18):
 *  - GET  /wiki/api/v2/spaces?keys=KEY   resolve a space by key
 *  - GET  /wiki/api/v2/spaces?limit=50   list spaces (to offer choices)
 *  - POST /wiki/api/v2/pages             { spaceId, status, title, body: { representation: 'storage', value } }
 */
import api, { route } from '@forge/api';
import { UserFacingError } from './jira.js';

async function confluence(path, options = {}) {
  const response = await api.asUser().requestConfluence(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`Confluence returned ${response.status}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/** Lists up to 50 spaces the user can see, as { key, name }. */
export async function listSpaces() {
  const result = await confluence(route`/wiki/api/v2/spaces?limit=50`);
  return (result.results || []).map((s) => ({ key: s.key, name: s.name }));
}

/**
 * Finds a space from what the user typed: a key ("ORBREL") or a name.
 * Asks back with the list of spaces when it cannot decide.
 */
export async function resolveSpace(spaceInput) {
  const input = String(spaceInput || '').trim();
  if (input) {
    const byKey = await confluence(route`/wiki/api/v2/spaces?keys=${input.toUpperCase()}`);
    if (byKey.results?.length === 1) return { id: byKey.results[0].id, key: byKey.results[0].key, name: byKey.results[0].name };
  }
  const spaces = await confluence(route`/wiki/api/v2/spaces?limit=50`);
  const all = spaces.results || [];
  const match = input ? all.filter((s) => s.name.toLowerCase().includes(input.toLowerCase())) : [];
  if (match.length === 1) return { id: match[0].id, key: match[0].key, name: match[0].name };
  throw new UserFacingError(
    input ? `I could not find a single Confluence space matching "${input}".` : 'In which Confluence space should I publish the decision record?',
    { availableSpaces: all.map((s) => ({ key: s.key, name: s.name })) },
  );
}

/** Creates the page and returns its link. */
export async function createPage(spaceId, title, storage) {
  const page = await confluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value: storage } }),
  });
  const base = page._links?.base || '';
  return { id: page.id, title: page.title, url: `${base}${page._links?.webui || ''}` };
}
