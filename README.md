# Go/No-Go

**A deterministic release gate for Product Owners, built on Rovo.**

It is Friday before a release. The Product Owner must say go or no-go, then write the release notes for stakeholders. They ask Rovo:

> Where are we on release 2.4 of ORB, and what is blocking?

Go/No-Go reads the Jira version, computes a readiness score with fixed rules, shows the arithmetic and lists every risk with its Jira key. Then it acts, each time after the user confirms Rovo's confirmation card:

- **moves** the blocking issues out of the release for real, after a simulation;
- **comments** on each blocker in Jira, with the rule that blocks and how to clear it;
- **releases** the version in Jira, and refuses to if the gate says NO-GO;
- **publishes** the decision record to Confluence.

It also drafts release notes grouped by theme. The score is computed by code, not by the model, and the code decides what may be written. The model reads the result and explains it. It never invents an issue, a status or a number.

## For judges

| Time | Path |
|---|---|
| 1 minute | Watch the video. The score changes live when a blocker is fixed in Jira. |
| 5 minutes | Install, seed the demo data, ask the conversation starters. |
| 15 minutes | Walk the full release: descope for real, comment on blockers, fix them, release. Read `src/scoring.js` and `src/plans.js`, run `npm test`. |

### Install and test (5 minutes)

1. Install the app on your Atlassian site with the installation link from the Devpost page (site admin needed). The site needs Rovo, for example a Forge demo site. Keep both **Jira** and **Confluence** ticked. Check afterwards that both are listed under your site's apps: in our test, the first pass installed Jira only, and opening the link a second time added Confluence. Without Confluence, everything works except publishing, and the agent says so.
2. Create the fictional demo data. Open your Jira site in the browser, open the DevTools console, paste the content of [`demo/seed-in-browser.js`](demo/seed-in-browser.js) and press Enter. It creates a project `ORB` ("Orbit Mobile (fictional demo data)") with two versions:
   - `2.4.0`: 15 issues with 8 planted risks.
   - `2.5.0`: 10 clean, shipped issues.
   It uses your logged-in session, needs Jira admin rights, and refuses to run twice on the same project.
3. Open Rovo Chat, pick the agent **Go/No-Go**, and try:
   - `Where are we on release 2.4 of ORB, and what is blocking?` Expected: **NO-GO, score 20/100**, blockers ORB-1, ORB-2, ORB-3.
   - `Can we ship 2.5.0 of ORB?` Expected: **GO, score 100/100**.
   - `Write the release notes for ORB 2.4.0` Expected: a NO-GO warning, then the notes by theme with every Jira key.
   - `What if we move ORB-2 and ORB-5 out of 2.4?` Expected: simulation **20 -> 48**, nothing changed in Jira.
4. Prove it is not hard-coded: move **ORB-1** to Done in Jira, then ask again. Expected: **score 40/100**, ORB-1 no longer listed.
5. Act, from NO-GO to released. Each step shows a Rovo confirmation card first:
   - `Move ORB-2 and ORB-5 out of 2.4 for real` Expected: both issues leave the version, live score **48**.
   - `Comment on the blockers of ORB 2.4.0` Expected: one comment on ORB-1 and one on ORB-3, each naming the rule and the fix.
   - `Release ORB 2.4.0` Expected: **refused**, still NO-GO. Nothing changes in Jira.
   - In Jira, move ORB-1 to Done and add a "Migration" heading to the description of ORB-3. Ask again. Expected: **GO, score 88/100**.
   - `Release ORB 2.4.0` Expected: version 2.4.0 marked released today.
6. Publish the decision: create any Confluence space you can edit (for example key `ORBREL`), then ask `Publish the decision record for ORB 2.4 in space ORBREL`. Rovo shows a confirmation card; after you confirm, the agent returns a link to the new page: verdict badge, score arithmetic, risks linked to Jira, release notes.

## How the gate works

Every rule is a small pure function in [`src/scoring.js`](src/scoring.js). Each finding removes a fixed number of points from 100.

| Rule | Severity | Weight | Triggered when |
|---|---|---|---|
| Critical bug still open | blocker | 20 | A bug with priority Critical or Highest is not in the Done category |
| Breaking change without migration notes | blocker | 20 | Label `breaking-change` and no "Migration" text in the description |
| Issue not done | major | 8 | The issue is in the version but not Done (open critical bugs are not counted twice) |
| Missing description | minor | 3 | Description empty or shorter than 20 characters |
| Not estimated | minor | 3 | A story or task (not a bug, epic or sub-task) has no story points |

**Verdict:** GO only if there is no blocker and the score is at least 80. An empty version is NO-GO.

Every answer carries the arithmetic, for example `100 - 2x20 (Critical bug still open) - 1x20 (Breaking change without migration notes) - 1x8 (Issue not done) - 2x3 (Missing description) - 2x3 (Not estimated) = 20`.

| Benefit for the PO | Capability | Code |
|---|---|---|
| A verdict they can defend | Fixed rules, same input gives same output | `src/scoring.js` |
| Every risk is traceable | Each finding carries its Jira key | `findRisks()` |
| A number anyone can recompute | Score formula returned with every assessment | `explainScore()` |
| The Friday lever: cut scope | Descoping simulation with the same rules, nothing written | `simulateDescope()` |
| Notes ready for stakeholders | Shipped items only, by theme, breaking changes first, unshipped work listed apart | `src/notes.js` |
| From verdict to done | Move issues out, comment on blockers, release the version, each after a confirmation card | `src/plans.js`, `src/jira.js` |
| A gate the model cannot bypass | Release is re-checked from live Jira data and refused unless GO | `releaseGuard()` |
| A decision record to share | One Confluence page, after Rovo's confirmation card and a permission check | `src/record.js`, `src/confluence.js` |
| Works on any Jira site | Story point fields and issue types are discovered, French and English names handled | `src/normalize.js`, `src/jira.js` |
| Sees only what the user may see | Jira reads are made as the user; Confluence writes are checked against the user's permissions first | `src/jira.js`, `src/confluence.js` |

## Measured results

Measured on the fictional demo dataset (25 issues, 2 versions, 8 planted risks):

- **Planted risks found: 8 of 8, with no false positive** on version 2.4.0, and **0 findings** on the clean version 2.5.0. Checked by `npm test` against the raw Jira response captured from the demo site, and end to end in Rovo Chat.
- **Live fix:** closing ORB-1 in Jira moves the score from 20 to 40 on the next question.
- **Full release, live:** on the demo site, moving ORB-2 and ORB-5 out gave 48, the release was refused at 48, and after fixing ORB-1 and ORB-3 the score was 88 and the version was released. The same path is a unit test.
- **Response time in Rovo Chat:** 8 to 11 seconds per answer (assessment, simulation, GO check, re-check, notes), and 9 seconds from confirmation to published Confluence page. After confirmation, the Jira writes took 7 to 12 seconds (move out, comments, release). Recorded runs on the demo site, 18 December 2026.
- **31 unit tests**, including determinism (same result whatever the issue order), XML escaping of Jira text in the Confluence page, and a well-formedness check of the page markup.

The dataset is small and was written by the author, so these numbers show the rules behave as specified. They do not measure accuracy on real-world backlogs.

## Architecture

```
Rovo Chat  ->  rovo:agent "Go/No-Go" (prompt: never compute, always cite keys)
                 |  calls one of 7 actions (3 GET; 4 UPDATE or CREATE, each behind a Rovo confirmation card)
                 v
           Forge functions (src/index.js)
                 |  Jira: api.asUser().requestJira            Confluence: api.asApp() after a user permission check
                 v                                            v
           Jira REST v3: project, versions,          Confluence REST: spaces (v2), permission check (v1),
           fields, search/jql; edit issue,           create page (v2)
           add comment, update version
                 |
                 v
           normalize.js -> scoring.js -> notes.js -> record.js, plans.js   (pure, unit tested)
```

- **Read actions (GET):** `assess-release-readiness` (with optional `descope` simulation), `draft-release-notes`, `get-release-issues`.
- **Write actions, each behind a confirmation card:** `move-issues-out-of-release` (UPDATE), `comment-on-blockers` (CREATE), `release-version` (UPDATE), `publish-decision-record` (CREATE).
- **What gets written is decided by code.** `src/plans.js` only moves keys that are really in the release, merges several blockers of one issue into one comment, and refuses to release a version that is not GO, re-checked from live Jira data at the moment of the release.
- **Scopes:** `read:jira-work`, `write:jira-work` (move issues out, comments), `manage:jira-project` (mark a version released), `read:space:confluence`, `write:page:confluence`, `read:content.permission:confluence`. Jira writes are made as the user, so Jira refuses anything they could not do by hand: Edit issues, Add comments, Administer Projects for the release. Endpoints, permissions and scopes were read in Atlassian's official REST v3 OpenAPI spec.
- **Guided next step:** a `followUpPrompt` makes Rovo suggest the next useful step in release order (simulate, apply, comment, release, notes, publish) with the real Jira keys, and never suggests releasing a NO-GO version.
- **No LLM call from our code.** Rovo does the conversation, our functions provide data and arithmetic.

### Real challenges

- `GET /rest/api/3/search` now returns 410 Gone. The app uses `/rest/api/3/search/jql` with token pagination.
- Story point fields have different ids per site, and issue type names are localised. Both are discovered at run time.
- Confluence REST v2 rejects classic scopes ("scope does not match"); it needs granular scopes.
- `asUser()` calls to Confluence from a Rovo chat opened in Jira kept asking for authentication on our test site. Writes now run as the app, gated by Confluence's own permission check for the chatting user (account id from the Forge context, never from model inputs).

## Limits

- The rules are a fixed, opinionated set. Teams with other conventions (another label for breaking changes, another priority scheme) would need to adapt `src/scoring.js`.
- Releasing needs the Administer Projects permission in Jira, as it does by hand. A PO without it gets a clear refusal.
- Moving issues out unschedules them unless the user names a target version. The app does not create versions.
- Comments are posted again if the user asks again; the app does not deduplicate them.
- The decision record is a new page each time; the app does not update earlier records.
- The write permission check uses "can edit the space home page" as the test, which is stricter than "can create pages" on some sites.
- Themes come from the first Jira component of each issue. Issues without a component go to "General".
- Versions with more than 2,000 issues are truncated (20 pages of 100).

## Development

```
npm install
npm test              # 31 unit tests, node:test, no extra dependency
forge deploy -e development
forge install --upgrade
```

All demo data in this repository is fictional.
