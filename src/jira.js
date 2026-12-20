/**
 * jira.js
 *
 * The only file that talks to Jira. Reads are GETs; the three writes at the
 * bottom of the file run only from actions whose actionVerb is UPDATE or
 * CREATE, i.e. after the user confirmed Rovo's confirmation card.
 *
 * Requests are made with `api.asUser()`, so Jira applies the permissions of
 * the person chatting with the agent: they only see issues they can already
 * see in Jira. No extra authorisation logic is needed on our side.
 *
 * Endpoints used (all verified against a live Jira Cloud site on 2026-12-18):
 *  - GET /rest/api/3/project/{key}             resolve a project by key
 *  - GET /rest/api/3/project/search?query=...  resolve a project by name
 *  - GET /rest/api/3/project/{key}/versions    list releases
 *  - GET /rest/api/3/field                     discover story point fields
 *  - GET /rest/api/3/search/jql                search issues (the old /search returns 410 Gone)
 *
 * Writes (method, path, permission and scope read in Atlassian's official
 * OpenAPI spec, swagger-v3.v3.json, on 2026-12-18):
 *  - PUT  /rest/api/3/issue/{key}          "Edit issues" permission, scope write:jira-work
 *  - POST /rest/api/3/issue/{key}/comment  "Add comments" permission, scope write:jira-work
 *  - PUT  /rest/api/3/version/{id}         "Administer Projects" permission, scope manage:jira-project
 *  - PUT/DELETE /rest/api/3/project/{key}/properties/{prop}  "Administer Projects", scope manage:jira-project
 *    (team rules and decision history; see setProjectHistory for the one asApp fallback)
 *  - GET  /rest/api/3/mypermissions        scope read:jira-work, used before that fallback
 * Because they also go through asUser(), Jira refuses any write the person
 * chatting could not do by hand in Jira. The app adds no rights of its own.
 */
import api, { route } from '@forge/api';
import { normalizeIssue } from './normalize.js';
import { matchVersion } from './versions.js';

/** Thrown for problems the user can fix (unknown project, unknown version). */
export class UserFacingError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.extra = extra;
  }
}

/** GET helper: returns parsed JSON, or throws with the HTTP status. */
async function getJson(path) {
  const response = await api.asUser().requestJira(path, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`Jira returned ${response.status} for ${path}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * Write helper (PUT or POST with a JSON body), as the user.
 * Returns the parsed JSON, or null for an empty 204 answer.
 * Throws a UserFacingError on 403 so the agent can say "you are not allowed".
 */
async function sendJson(method, path, body) {
  const response = await api.asUser().requestJira(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 403 || response.status === 401) {
    throw new UserFacingError('Jira refused this change: your Jira account does not have the permission it needs. Nothing was changed by this step.');
  }
  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`Jira returned ${response.status} for ${method} ${path}: ${text.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/** Edits one issue with a documented `update` body (see plans.fixVersionUpdate). */
export async function editIssue(key, body) {
  await sendJson('PUT', route`/rest/api/3/issue/${key}`, body);
}

/** Adds one comment (ADF body) to an issue. Returns the new comment id. */
export async function addComment(key, adf) {
  const comment = await sendJson('POST', route`/rest/api/3/issue/${key}/comment`, { body: adf });
  return comment?.id || null;
}

/** Marks a version released on the given date (yyyy-mm-dd). */
export async function markVersionReleased(versionId, releaseDate) {
  const v = await sendJson('PUT', route`/rest/api/3/version/${versionId}`, { released: true, releaseDate });
  return { id: v?.id, name: v?.name, released: Boolean(v?.released), releaseDate: v?.releaseDate || releaseDate };
}

/**
 * Reads the team's gate rules stored on the project (project property, see config.js).
 * Returns undefined when the project has none (Jira answers 404), so the default rules apply.
 * Needs Browse Projects, like every other read here.
 */
export async function getProjectRules(projectKey, propertyKey) {
  try {
    const property = await getJson(route`/rest/api/3/project/${projectKey}/properties/${propertyKey}`);
    return property?.value;
  } catch (error) {
    if (error.status === 404) return undefined;
    throw error;
  }
}

/**
 * Stores the team's gate rules on the project, as the user. Jira only accepts it
 * from a project admin (Administer Projects or Administer Jira); anyone else gets
 * a clear refusal from sendJson.
 */
export async function setProjectRules(projectKey, propertyKey, value) {
  await sendJson('PUT', route`/rest/api/3/project/${projectKey}/properties/${propertyKey}`, value);
}

/** Removes the team's rules from the project, so the default rules apply again. Same permission as setProjectRules. */
export async function deleteProjectRules(projectKey, propertyKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}/properties/${propertyKey}`, { method: 'DELETE' });
  if (response.status === 403 || response.status === 401) {
    throw new UserFacingError('Jira refused this change: your Jira account does not have the permission it needs. Nothing was changed by this step.');
  }
  if (!response.ok && response.status !== 404) throw new Error(`Jira returned ${response.status} when deleting the project property.`);
}

/**
 * Reads the gate's decision history (see history.js) stored on the project.
 * Same as getProjectRules: undefined when there is none yet. Needs Browse Projects.
 */
export const getProjectHistory = getProjectRules;

/** True when the user chatting can browse the project (GET /rest/api/3/mypermissions, scope read:jira-work). */
export async function userCanBrowseProject(projectKey) {
  const result = await getJson(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=BROWSE_PROJECTS`);
  return result?.permissions?.BROWSE_PROJECTS?.havePermission === true;
}

/**
 * Stores the decision history on the project.
 *
 * Jira only lets project admins write project properties. A Product Owner who
 * is not a project admin must still be able to record a decision, so:
 *  1. we first try as the user (project admins: Jira checks everything itself);
 *  2. if Jira refuses (403), we write as the app, but ONLY after checking with
 *     Jira that this user can browse the project. The history holds nothing the
 *     user could not already see (issue keys, rule ids, scores), and it is only
 *     written from actions the user confirmed (publish a record, release).
 * Returns 'user', 'app', or throws if the user cannot browse the project.
 */
export async function setProjectHistory(projectKey, propertyKey, value) {
  const path = route`/rest/api/3/project/${projectKey}/properties/${propertyKey}`;
  const init = { method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
  const asUser = await api.asUser().requestJira(path, init);
  if (asUser.ok) return 'user';
  if (asUser.status !== 403) throw new Error(`Jira returned ${asUser.status} when storing the decision history.`);
  if (!(await userCanBrowseProject(projectKey))) {
    throw new UserFacingError('You cannot browse this project in Jira, so the decision history was not stored.');
  }
  const asApp = await api.asApp().requestJira(path, init);
  if (!asApp.ok) throw new Error(`Jira returned ${asApp.status} when storing the decision history as the app.`);
  return 'app';
}

/**
 * Finds a project from what the user typed: a key ("ORB") or a name ("Orbit").
 * @returns {Promise<{ id: string, key: string, name: string }>}
 */
export async function resolveProject(projectInput) {
  const input = String(projectInput || '').trim();
  if (!input) throw new UserFacingError('Which Jira project is this release in? Give me its key or name.');

  // 1. Try it as a key (or id).
  try {
    const p = await getJson(route`/rest/api/3/project/${input.toUpperCase()}`);
    return { id: p.id, key: p.key, name: p.name };
  } catch (error) {
    if (error.status !== 404) throw error;
  }

  // 2. Fall back to a name search.
  const result = await getJson(route`/rest/api/3/project/search?query=${input}&maxResults=10`);
  const values = result.values || [];
  const exact = values.find((p) => p.name.toLowerCase() === input.toLowerCase());
  const match = exact || (values.length === 1 ? values[0] : null);
  if (!match) {
    throw new UserFacingError(`I could not find a single Jira project matching "${input}".`, {
      candidates: values.map((p) => ({ key: p.key, name: p.name })),
    });
  }
  return { id: match.id, key: match.key, name: match.name };
}

/** Lists the versions of a project, in the order Jira returns them. */
export async function listVersions(projectKey) {
  const versions = await getJson(route`/rest/api/3/project/${projectKey}/versions`);
  return versions.map((v) => ({ id: v.id, name: v.name, released: Boolean(v.released), releaseDate: v.releaseDate || null }));
}

/** Finds the ids of every "Story point..." custom field on this site. */
export async function discoverStoryPointFields() {
  const fields = await getJson(route`/rest/api/3/field`);
  return fields.filter((f) => /^story point/i.test(f.name)).map((f) => f.id);
}

/**
 * Loads every issue of a version, following pagination (nextPageToken).
 * @returns {Promise<ReturnType<typeof normalizeIssue>[]>}
 */
export async function fetchVersionIssues(projectKey, versionId, storyPointFieldIds) {
  // Ids are numeric strings from Jira, and the key is validated by Jira, so the
  // JQL is safe. Quotes around the key protect reserved words.
  const jql = `project = "${projectKey}" AND fixVersion = ${Number(versionId)} ORDER BY key ASC`;
  const fields = ['summary', 'status', 'issuetype', 'priority', 'labels', 'description', 'components', ...storyPointFieldIds].join(',');
  const issues = [];
  let nextPageToken;
  // Hard cap so a huge version cannot exhaust the function timeout.
  for (let page = 0; page < 20; page += 1) {
    // `route` escapes every interpolated value, so the JQL and token are URL-safe.
    // It returns a Route object (not a string), hence two templates instead of concatenation.
    const path = nextPageToken
      ? route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=100&nextPageToken=${nextPageToken}`
      : route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=100`;
    const result = await getJson(path);
    for (const raw of result.issues || []) issues.push(normalizeIssue(raw, storyPointFieldIds));
    if (result.isLast !== false || !result.nextPageToken) break;
    nextPageToken = result.nextPageToken;
  }
  return issues;
}

/**
 * One call that every action uses: project + version + issues.
 * @returns {Promise<{ project: object, version: object, issues: object[] }>}
 */
export async function loadRelease(projectInput, versionInput) {
  const project = await resolveProject(projectInput);
  const versions = await listVersions(project.key);
  const { version, candidates } = matchVersion(versions, versionInput);
  if (!version) {
    throw new UserFacingError(
      versionInput
        ? `Version "${versionInput}" is ambiguous or not found in ${project.key}.`
        : `Which version of ${project.key}?`,
      { availableVersions: candidates.map((v) => v.name) },
    );
  }
  const storyPointFieldIds = await discoverStoryPointFields();
  const issues = await fetchVersionIssues(project.key, version.id, storyPointFieldIds);
  return { project, version, versions, issues };
}
