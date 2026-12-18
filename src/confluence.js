/**
 * confluence.js
 *
 * The only file that writes anything, and it writes exactly one thing: a new
 * Confluence page holding the decision record, after the user confirmed
 * Rovo's confirmation card (the action's actionVerb is CREATE).
 *
 * Why asApp() here, and how the user's rights are still enforced:
 *  - On our test site, `asUser().requestConfluence` called from a Rovo chat
 *    opened in Jira kept failing with NEEDS_AUTHENTICATION_ERR, even after the
 *    user granted consent (observed 2026-12-18). Jira reads with asUser work.
 *  - So Confluence calls are made as the app, and BEFORE any read or write we
 *    check, with Confluence's own permission API, that the person chatting
 *    (accountId taken from the Forge context, never from the inputs) can read
 *    the space and edit its home page. If not, nothing is written.
 *
 * Endpoints (verified on a live Confluence Cloud site on 2026-12-18):
 *  - GET  /wiki/api/v2/spaces?keys=KEY                        resolve a space by key
 *  - POST /wiki/rest/api/content/{id}/permission/check        { subject: { type: 'user', identifier }, operation }
 *  - POST /wiki/api/v2/pages                                  { spaceId, status, title, body: { representation: 'storage', value } }
 */
import api, { route } from '@forge/api';
import { UserFacingError } from './jira.js';

async function confluence(path, options = {}) {
  const response = await api.asApp().requestConfluence(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.text();
    // Seen on a live site: 403 when the app was installed for Jira only.
    // Tell the user how to fix it instead of failing with a raw error.
    if (response.status === 403 && /not installed/i.test(body)) {
      throw new UserFacingError(
        'Go/No-Go is installed for Jira but not for Confluence on this site, so I cannot publish. '
          + 'A site admin can open the installation link again and add Confluence. The assessment and the release notes still work.',
      );
    }
    const error = new Error(`Confluence returned ${response.status}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * Asks Confluence whether a user may perform an operation on a piece of content.
 * Operations accepted by this endpoint include "read" and "update" ("create" is rejected).
 * Any error (unknown user, unknown content) counts as "no permission".
 */
export async function userCan(accountId, contentId, operation) {
  try {
    const result = await confluence(route`/wiki/rest/api/content/${contentId}/permission/check`, {
      method: 'POST',
      body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation }),
    });
    return result.hasPermission === true;
  } catch {
    return false;
  }
}

/**
 * Finds a space by key and checks that the user can use it.
 * The same message is returned for "does not exist" and "no access", so the
 * app never reveals the existence of a space the user cannot see.
 */
export async function resolveSpaceForUser(spaceInput, accountId) {
  const input = String(spaceInput || '').trim().toUpperCase();
  if (!input) throw new UserFacingError('In which Confluence space should I publish the decision record? Give me its space key.');
  if (!accountId) throw new UserFacingError('I could not identify you, so I will not write to Confluence.');

  const byKey = await confluence(route`/wiki/api/v2/spaces?keys=${input}`);
  const space = byKey.results?.[0];
  const notAvailable = new UserFacingError(`Space "${input}" was not found, or you are not allowed to publish there.`);
  if (!space || !space.homepageId) throw notAvailable;

  const canRead = await userCan(accountId, space.homepageId, 'read');
  const canEdit = canRead && (await userCan(accountId, space.homepageId, 'update'));
  if (!canEdit) throw notAvailable;
  return { id: space.id, key: space.key, name: space.name, homepageId: space.homepageId };
}

/** Creates the page under the space home page and returns its link. */
export async function createPage(space, title, storage) {
  const page = await confluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({
      spaceId: space.id,
      parentId: space.homepageId,
      status: 'current',
      title,
      body: { representation: 'storage', value: storage },
    }),
  });
  const base = page._links?.base || '';
  return { id: page.id, title: page.title, url: `${base}${page._links?.webui || ''}` };
}
